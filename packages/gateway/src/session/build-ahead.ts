import { loadConfig, prepareWindowOf, type Config, type PrepareWindow } from "../config.ts";
import { planCalendar, type CalendarClass } from "../calendar/engine.ts";
import type { QueueRow, SessionRow, Store } from "../state/store.ts";
import { budgetStatus } from "../usage/budget.ts";
import { aheadFresh, cannotMakeAhead, readingsOf, type ClassReadings } from "./ahead.ts";
import { buildBlueprint, nextSlot } from "./blueprint.ts";
import { PREPARE_AHEAD_MS } from "./scheduler.ts";
import type { Blueprint } from "./blueprint.ts";
import { addLocalDays, localDateOf } from "./chosen-day.ts";
import type { LessonQueue } from "./queue.ts";
import type { SessionPreparer } from "./prepare.ts";

/** How many days a prepare-ahead window covers, counting today (BA1). */
export function windowDays(window: PrepareWindow): number {
  if (window === "3d") return 3;
  if (window === "week") return 7;
  return 0;
}

export type LessonBuildState = "ready" | "making" | "failed" | "waiting";

/** How a class's lesson stands (BA2), shown on the calendar. */
export interface LessonStatus {
  state: LessonBuildState;
  /** For waiting: what it waits on; for failed: what went wrong. */
  message?: string;
  /** The queue item behind a being-made, failed or ready lesson (retry uses it). */
  itemId?: string;
  /** Waiting because its course readings aren't downloaded yet. */
  readings?: { count: number; sites: string[] };
}

export interface AheadClass {
  learnerId: string;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  conceptId: string;
  title: string;
  date: string;
  start: string | null;
  minutes: number | null;
  status: "planned" | "to_plan";
}

/** The classes whose first day is in the next `days` days (today included), soonest first. */
export function classesAhead(store: Store, learnerId: string, now: Date, days: number): AheadClass[] {
  if (days <= 0) return [];
  const learner = store.getLearner(learnerId);
  const today = localDateOf(learner, now);
  const end = addLocalDays(today, days - 1);
  const plan = planCalendar(store, { learnerId, now });
  return plan.classes
    .filter((c): c is CalendarClass & { conceptId: string; status: "planned" | "to_plan" } => (c.status === "planned" || c.status === "to_plan") && !!c.conceptId && !!c.days[0] && c.days[0].date >= today && c.days[0].date <= end)
    .map((c) => ({
      learnerId,
      goalId: c.goalId,
      goalSlug: c.goalSlug,
      goalStatement: c.goalStatement,
      conceptId: c.conceptId,
      title: c.title,
      date: c.days[0]!.date,
      start: c.days[0]!.start,
      minutes: c.minutes,
      status: c.status,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? "00:00").localeCompare(b.start ?? "00:00") || a.title.localeCompare(b.title) || a.goalId.localeCompare(b.goalId));
}

/** Ready or under-way sessions on a concept (current or on the shelf), newest first. */
function sessionsForConcept(store: Store, goalId: string, conceptId: string): SessionRow[] {
  return store.db
    .all<{ id: string }>(
      `SELECT id FROM sessions WHERE goal_id = ? AND status IN ('preparing','ready','active')
         AND json_extract(blueprint, '$.focus.conceptId') = ? ORDER BY created_at DESC, rowid DESC`,
      goalId,
      conceptId,
    )
    .map((r) => store.session(r.id));
}

/** The learner's queue item for a lesson on this concept, if there is one. */
function queueItemFor(store: Store, goalId: string, conceptId: string): QueueRow | undefined {
  return store.lessonQueue().find((q) => q.kind === "lesson" && q.goalId === goalId && q.conceptId === conceptId);
}

export interface BuildAheadDeps {
  store: Store;
  queue: LessonQueue;
  preparer?: SessionPreparer | undefined;
  now?: () => Date;
  config?: () => Promise<Config>;
  allowed?: () => boolean | Promise<boolean>;
}

/**
 * The build planner (BA1): takes the engine's classes inside the learner's window, in every active goal of each
 * learner, soonest first, and has their missing lessons built one at a time by the lesson queue, after anything the
 * learner asked for. It runs within the monthly budget, retries a failed build hourly up to three times, and remakes a
 * stale lesson once near its day.
 */
export class BuildPlanner {
  readonly #deps: BuildAheadDeps;

  constructor(deps: BuildAheadDeps) {
    this.#deps = deps;
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  async #config(): Promise<Config> {
    return this.#deps.config ? this.#deps.config() : loadConfig();
  }

  async #allowed(config: Config, now: Date): Promise<boolean> {
    if (this.#deps.allowed) return this.#deps.allowed();
    return budgetStatus(this.#deps.store.db, config, this.#deps.store.budgetTimezone(), now).backgroundAllowed;
  }

  /** Build ahead for every learner's window, or catch up after the app was off. */
  async tick(): Promise<QueueRow[]> {
    const config = await this.#config();
    const days = windowDays(prepareWindowOf(config));
    if (days <= 0) return [];
    return this.#run(config, days, false, null);
  }

  /** **Prepare my week** (BA2): the next seven days' lessons at once, whatever the window is. */
  async prepareWeek(learnerId: string | null = null): Promise<QueueRow[]> {
    const config = await this.#config();
    return this.#run(config, 7, true, learnerId);
  }

  async #run(config: Config, days: number, force: boolean, onlyLearner: string | null): Promise<QueueRow[]> {
    const { store, queue } = this.#deps;
    const now = this.#now();
    const learners = onlyLearner ? [store.getLearner(onlyLearner)] : store.listLearners();
    // Every learner's classes together, soonest first.
    const classes = learners
      .flatMap((l) => classesAhead(store, l.id, now, days))
      .sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? "00:00").localeCompare(b.start ?? "00:00") || a.title.localeCompare(b.title) || a.goalId.localeCompare(b.goalId) || a.learnerId.localeCompare(b.learnerId));
    if (!classes.length) return [];
    const todayByLearner = new Map(learners.map((l) => [l.id, localDateOf(l, now)]));
    const queued: QueueRow[] = [];
    for (const cls of classes) {
      if (!force && !(await this.#allowed(config, now))) break;
      const goal = store.getGoal(cls.goalId);
      if (cannotMakeAhead(store, goal, cls.conceptId)) continue;
      if (readingsOf(store, cls.goalId, cls.conceptId).waiting) continue;

      const item = queueItemFor(store, cls.goalId, cls.conceptId);
      const sessions = sessionsForConcept(store, cls.goalId, cls.conceptId).filter((s) => s.blueprint && (s.blueprint as Blueprint).focus?.conceptId === cls.conceptId);
      const live = sessions.find((s) => s.status === "active" || s.status === "preparing");
      const shelf = sessions.find((s) => s.status === "ready");
      const today = todayByLearner.get(cls.learnerId)!;
      const near = cls.date <= addLocalDays(today, 1);
      const stale = (s: SessionRow): boolean => {
        const bp = s.blueprint as Blueprint;
        return Boolean(bp.ahead && !aheadFresh(store, s) && near && bp.ahead.rebuilt < 1);
      };
      if (item) {
        if (item.auto && (live || (shelf && !stale(shelf)))) {
          // A ready or under-way lesson is there already: a failed planner item for it is obsolete and not retried.
          if (item.state === "failed") queue.remove(item.id);
          else if (force && item.state !== "ready") store.setQueueItemExplicit(item.id, true);
          continue;
        }
        if (item.auto && shelf && stale(shelf) && item.state !== "building") {
          // A lesson built ahead that went stale is made again at most once, near its day (BA1).
          queue.remove(item.id);
          store.updateSession(shelf.id, { status: "discarded" });
          const made = queue.addAhead(cls.goalId, cls.conceptId, true, force);
          if (made) queued.push(made);
          continue;
        }
        if (force && item.auto && item.state !== "building" && !item.explicit) store.setQueueItemExplicit(item.id, true);
        // A failed planner build is tried again after an hour, up to three times (BA1); Prepare my week tries now.
        if (item.state === "failed" && (force || (item.auto && item.attempts < 3 && item.endedAt && now.getTime() - new Date(item.endedAt).getTime() >= 3600_000))) {
          queued.push(queue.retry(item.id));
        }
        continue;
      }

      if (live) continue;
      if (shelf) {
        if (stale(shelf)) {
          const auto = store.lessonQueue().find((q) => q.kind === "lesson" && q.auto && q.sessionId === shelf.id);
          if (auto) queue.remove(auto.id);
          else store.updateSession(shelf.id, { status: "discarded" });
          const made = queue.addAhead(cls.goalId, cls.conceptId, true, force);
          if (made) queued.push(made);
        }
        continue;
      }

      const made = queue.addAhead(cls.goalId, cls.conceptId, false, force);
      if (made) queued.push(made);
    }
    return queued;
  }
}

/** What a class's lesson is doing now (BA2), from the queue, sessions and what can't be built ahead. */
export function lessonStatus(store: Store, cls: { goalId: string; goalSlug: string; conceptId: string | null; status?: string }, opts: { preparer?: SessionPreparer; config?: Config; due?: boolean; now?: Date; budgetReached?: boolean } = {}): LessonStatus | undefined {
  if (!cls.conceptId) return undefined;
  const now = opts.now ?? new Date();
  // A ready or under-way lesson is the answer, even if an old planner item beside it failed or waits.
  const sessions = sessionsForConcept(store, cls.goalId, cls.conceptId);
  const live = sessions.find((s) => s.status === "preparing");
  if (live || opts.preparer?.preparingFor(cls.goalId) === cls.conceptId) return { state: "making" };
  const current = sessions.find((s) => s.status === "active" || s.status === "ready");
  if (current) return { state: "ready" };
  const item = queueItemFor(store, cls.goalId, cls.conceptId);
  if (item) {
    if (item.state === "building") return { state: "making", itemId: item.id };
    if (item.state === "failed") return { state: "failed", message: item.message ?? "It couldn't be made.", itemId: item.id };
    if (item.state === "waiting") {
      const goal = store.getGoal(cls.goalId);
      const readings = readingsOf(store, cls.goalId, cls.conceptId);
      if (readings.waiting) return { state: "waiting", message: "Readings not downloaded", itemId: item.id, readings: { count: readings.count, sites: readings.sites } };
      if (cannotMakeAhead(store, goal, cls.conceptId)) return { state: "waiting", message: cannotMakeAhead(store, goal, cls.conceptId)!.reason, itemId: item.id };
      if (item.auto && !item.explicit && opts.budgetReached) return { state: "waiting", message: "Monthly budget reached", itemId: item.id };
      return { state: "waiting", message: "Waiting for its turn", itemId: item.id };
    }
    if (item.state === "ready") {
      if (cls.status === "planned") return { state: "ready", itemId: item.id };
    }
  }
  if (cls.status === "to_plan") return { state: "waiting", message: "Its roadmap needs to be planned first" };
  const goal = store.getGoal(cls.goalId);
  const cannot = cannotMakeAhead(store, goal, cls.conceptId);
  if (cannot) return opts.due === false ? undefined : { state: "waiting", message: cannot.reason };
  const readings = readingsOf(store, cls.goalId, cls.conceptId);
  if (readings.waiting) return opts.due === false ? undefined : { state: "waiting", message: "Readings not downloaded", readings: { count: readings.count, sites: readings.sites } };
  if (!opts.due) return undefined;
  if (opts.budgetReached) return { state: "waiting", message: "Monthly budget reached" };
  return { state: "waiting", message: "Waiting to be made" };
}

/** Concepts due to be made under the learner's prepare-ahead window: what a class with no lesson yet waits on. */
export function dueClasses(store: Store, learnerId: string, now: Date, config: Config, plan?: { classes: readonly CalendarClass[] }): Set<string> {
  const window = prepareWindowOf(config);
  const out = new Set<string>();
  if (window === "off") return out;
  const learner = store.getLearner(learnerId);
  if (window === "next") {
    const slot = nextSlot(learner, now);
    if (!slot || new Date(slot.start).getTime() - now.getTime() > PREPARE_AHEAD_MS) return out;
    for (const g of store.goalsOf(learnerId).filter((x) => x.status === "active" && !x.space)) {
      const focus = buildBlueprint(store, g.id, now, null, null).focus;
      if (focus) out.add(`${g.id}:${focus.conceptId}`);
    }
    return out;
  }
  const days = windowDays(window);
  if (days <= 0) return out;
  const today = localDateOf(learner, now);
  const end = addLocalDays(today, days - 1);
  const classes = plan?.classes ?? planCalendar(store, { learnerId, now }).classes;
  for (const c of classes) {
    if (c.status === "planned" && c.conceptId && c.days[0] && c.days[0].date >= today && c.days[0].date <= end) out.add(`${c.goalId}:${c.conceptId}`);
  }
  return out;
}

/** One class in **Prepare my week**'s list (BA2). */
export interface WeekClass {
  conceptId: string;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  title: string;
  date: string;
  start: string | null;
  /** Its lesson as it stands now; absent when not begun and can't be made. */
  status?: LessonStatus;
  /** Whether this click would build it (it has no lesson that is ready or being made, and isn't blocked). */
  toBuild: boolean;
  /** Why it can't be built, or is made by hand. */
  cannot?: string;
  readings: ClassReadings;
}

export interface WeekPlan {
  from: string;
  to: string;
  classes: WeekClass[];
  /** How many lessons this click would build. */
  toBuild: number;
  /** How many readings wait to be downloaded for them, and the sites they come from. */
  readings: number;
  sites: string[];
}

/** **Prepare my week**'s list (BA2): the next seven days' classes, what can't be made and why, what readings wait. */
export function prepareWeekPreview(store: Store, learnerId: string, now: Date, config: Config, preparer?: SessionPreparer): WeekPlan {
  const learner = store.getLearner(learnerId);
  const from = localDateOf(learner, now);
  const to = addLocalDays(from, 6);
  const classes: WeekClass[] = classesAhead(store, learnerId, now, 7).map((c) => {
    const goal = store.getGoal(c.goalId);
    const cannot = cannotMakeAhead(store, goal, c.conceptId)?.reason;
    const readings = readingsOf(store, c.goalId, c.conceptId);
    const status = lessonStatus(store, { goalId: c.goalId, goalSlug: c.goalSlug, conceptId: c.conceptId, status: c.status }, { ...(preparer ? { preparer } : {}), config, due: true, now });
    // Queued and waiting its turn is already being prepared: opening the dialog again must not offer to prepare it twice.
    const done = status?.state === "ready" || status?.state === "making" || (status?.state === "waiting" && status?.message === "Waiting for its turn");
    const toBuild = !done && !cannot;
    return {
      conceptId: c.conceptId,
      goalId: c.goalId,
      goalSlug: c.goalSlug,
      goalStatement: c.goalStatement,
      title: c.title,
      date: c.date,
      start: c.start,
      ...(status ? { status } : {}),
      toBuild,
      ...(cannot ? { cannot } : {}),
      readings,
    };
  });
  const building = classes.filter((c) => c.toBuild);
  return {
    from,
    to,
    classes,
    toBuild: building.length,
    readings: building.reduce((n, c) => n + c.readings.count, 0),
    sites: [...new Set(building.flatMap((c) => c.readings.sites))].sort(),
  };
}
