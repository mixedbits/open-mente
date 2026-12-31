import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { applyClassFit, classUndo, conceptHasWork, conceptStarted, discardLessonsForConcept, givenGoalFlag, oldLessonsCount, proposeClassFit, undoClassFit } from "../calendar/class-fit.ts";
import { calendarInRange, planCalendar, previewCalendar, type CalendarChanges, type CalendarOptions, type ChosenDay } from "../calendar/engine.ts";
import { checkCourses, courseLoads } from "../calendar/study-plan.ts";
import { loadConfig, openmenteHome } from "../config.ts";
import type { Fields } from "../standing/fields.ts";
import { chainFor, type Streamer } from "../models/runtime.ts";
import { LESSON_LENGTHS } from "../session/lesson-length.ts";
import { BuildPlanner, dueClasses, lessonStatus, prepareWeekPreview } from "../session/build-ahead.ts";
import type { SessionPreparer } from "../session/prepare.ts";
import type { LessonQueue } from "../session/queue.ts";
import { atLeastProficient } from "../state/mastery.ts";
import { StateError, type Goal, type Learner, type Store } from "../state/store.ts";
import { estimateCalls, estimateSession, type Estimate } from "../usage/estimate.ts";
import { budgetStatus } from "../usage/budget.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { withUsage } from "../usage/scope.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

export interface CalendarDeps {
  store?: Store;
  streamer?: Streamer;
  home?: string;
  openrouterPrices?: OpenRouterPrices;
  fields?: Fields;
  preparer?: SessionPreparer;
  lessonQueue?: LessonQueue;
  now?: () => Date;
}

const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d);
  }, "That isn't a date.");

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM.");

const SlotSchema = z.strictObject({
  weekday: z.number().int().min(0).max(6),
  start: Time,
  minutes: z.number().int().min(5).max(720),
});

const ChosenSchema = z.strictObject({
  date: Day,
  start: Time.nullish(),
  minutes: z.number().int().min(5).max(720).nullish(),
});

const ChangesSchema = z.strictObject({
  slots: z.array(SlotSchema).max(28).optional(),
  hours: z.record(z.string().min(1).max(64), z.number().positive().max(80)).optional(),
  chosen: z.record(z.string().min(1).max(64), ChosenSchema.nullable()).optional(),
});

const PreviewBody = z.strictObject({
  from: Day.optional(),
  to: Day.optional(),
  changes: ChangesSchema,
});

const SetChosenBody = z.strictObject({
  conceptId: z.string().min(1).max(64),
  ...ChosenSchema.shape,
});

const FitBody = z.strictObject({ hours: z.number().positive().max(80).optional() });

const ApplyBody = z.strictObject({
  masteryCriteria: z.string().trim().min(5).max(500),
  estHours: z.number().positive().max(80).nullable(),
  lessonLength: z.enum(LESSON_LENGTHS).nullable(),
  secondClass: z
    .strictObject({
      title: z.string().trim().min(2).max(120),
      masteryCriteria: z.string().trim().min(5).max(500),
      estHours: z.number().positive().max(80),
    })
    .nullish(),
});

/** The study times and each course's hours a week (CAL14); 0 hours pauses the course. */
const StudyPlanBody = z.strictObject({
  slots: z.array(SlotSchema).min(1).max(28),
  courses: z.array(z.strictObject({ goalId: z.string().min(1).max(64), hours: z.number().min(0).max(80) })).max(500),
});

const parseDate = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};
const addDays = (date: string, n: number): string => new Date(parseDate(date) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (date: string): number => new Date(parseDate(date)).getUTCDay();

/** Today's local date in the learner's time zone. */
function localToday(timezone: string): string {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    fmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  }
  const p = Object.fromEntries(fmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

function rangeDefault(store: Store, from: string | null, to: string | null): { from: string; to: string } {
  const learner = store.currentLearner();
  if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
  const today = localToday(learner.timezone);
  const start = from ?? today;
  const end = to ?? addDays(start, 30);
  if (start > end) throw new HttpError(400, "invalid", "The end of the range is before its start.");
  return { from: start, to: end };
}

function cleanChanges(input: z.infer<typeof ChangesSchema>): CalendarChanges {
  return {
    ...(input.slots ? { slots: input.slots } : {}),
    ...(input.hours ? { hours: input.hours } : {}),
    ...(input.chosen
      ? {
          chosen: Object.fromEntries(
            Object.entries(input.chosen).map(([id, c]) => {
              if (c === null) return [id, null];
              const day: ChosenDay = { date: c.date, ...(c.start !== undefined ? { start: c.start } : {}), ...(c.minutes !== undefined ? { minutes: c.minutes } : {}) };
              return [id, day];
            }),
          ),
        }
      : {}),
  };
}

/** The chosen-day rules PUT and preview share: today or later, start and minutes together, and both on a day with no study time. */
function validateChosenDay(learner: Learner, day: ChosenDay, today: string): void {
  if (day.date < today) throw new HttpError(400, "invalid", "Choose today or a later day.");
  const hasStart = day.start != null;
  const hasMinutes = day.minutes != null;
  if (hasStart !== hasMinutes) throw new HttpError(400, "invalid", "Give both a start time and a length, or neither.");
  const hasSlot = learner.slots.some((s) => s.weekday === weekdayOf(day.date));
  if (!hasSlot && !hasStart) {
    throw new HttpError(400, "invalid", "That day has no study time: choose a time and a length.");
  }
}

/** The chosen days kept in state, as the engine takes them. */
function storedChosen(store: Store, learner: Learner): Record<string, ChosenDay> {
  return Object.fromEntries(
    store.listChosenDays(learner.id).map((d) => [
      d.conceptId,
      { date: d.date, ...(d.start !== null ? { start: d.start } : {}), ...(d.minutes !== null ? { minutes: d.minutes } : {}) } satisfies ChosenDay,
    ]),
  );
}

/**
 * `/api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` (CAL1): every class and given date in a range of days, planned by code
 * from the learner's state; `/api/calendar/preview` (POST `{ from?, to?, changes }`): what a change would move or break;
 * and `/api/calendar/chosen` (PUT `{ conceptId, date, start?, minutes? }`) and `/api/calendar/chosen/:conceptId` (DELETE):
 * keep or let go a class's chosen day (CAL3).
 */
export async function handleCalendar(deps: CalendarDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const clearChosen = /^\/api\/calendar\/chosen\/([A-Za-z0-9-]+)$/.exec(path);
  const classRoute = /^\/api\/calendar\/class\/([A-Za-z0-9-]+)(?:\/(fit|apply|undo))?$/.exec(path);
  const aheadRoutes = path === "/api/calendar/prepare-week" || path === "/api/calendar/ahead";
  if (path !== "/api/calendar" && path !== "/api/calendar/preview" && path !== "/api/calendar/chosen" && !aheadRoutes && !clearChosen && !classRoute) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "The calendar isn't available.");
  const method = req.method ?? "GET";
  const home = deps.home ?? openmenteHome();
  const now = deps.now?.() ?? new Date();
  const planner = (): BuildPlanner | null =>
    deps.lessonQueue
      ? new BuildPlanner({
          store,
          queue: deps.lessonQueue,
          ...(deps.preparer ? { preparer: deps.preparer } : {}),
          now: () => now,
          config: () => loadConfig(home),
        })
      : null;
  if (path === "/api/calendar/prepare-week") {
    if (method !== "GET" && method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    const learner = store.currentLearner();
    if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
    const config = await loadConfig(home);
    if (method === "GET") {
      const preview = prepareWeekPreview(store, learner.id, now, config, deps.preparer);
      const estimate =
        preview.toBuild > 0
          ? await quickEstimate(() => estimateSession({ db: store.db, config, ...(deps.openrouterPrices ? { openrouter: deps.openrouterPrices } : {}) }, [preview.toBuild, preview.toBuild]))
          : null;
      sendJson(res, 200, { preview, estimate });
      return true;
    }
    await readJsonBody(req).catch(() => ({}));
    const build = planner();
    if (!build) throw new HttpError(503, "state_unavailable", "Building ahead isn't available.");
    const queued = await build.prepareWeek(learner.id);
    sendJson(res, 200, { ok: true, queued: queued.length });
    return true;
  }
  if (path === "/api/calendar/ahead") {
    if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    await readJsonBody(req).catch(() => ({}));
    const build = planner();
    if (!build) throw new HttpError(503, "state_unavailable", "Building ahead isn't available.");
    const queued = await build.tick();
    sendJson(res, 200, { ok: true, queued: queued.length });
    return true;
  }
  if (classRoute) {
    await handleClassRoute(deps, store, req, res, method, classRoute[1]!, classRoute[2]);
    return true;
  }
  if (path === "/api/calendar") {
    if (method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    const url = new URL(req.url ?? "/", "http://localhost");
    const rawFrom = url.searchParams.get("from");
    const rawTo = url.searchParams.get("to");
    if (rawFrom !== null && !Day.safeParse(rawFrom).success) throw new HttpError(400, "invalid", "That isn't a date.");
    if (rawTo !== null && !Day.safeParse(rawTo).success) throw new HttpError(400, "invalid", "That isn't a date.");
    const { from, to } = rangeDefault(store, rawFrom, rawTo);
    const learner = store.currentLearner()!;
    const options: CalendarOptions = { chosen: storedChosen(store, learner), now };
    const plan = planCalendar(store, options);
    const config = await loadConfig(home);
    const due = dueClasses(store, learner.id, now, config, plan);
    const budgetReached = budgetStatus(store.db, config, store.budgetTimezone(), now).state === "reached";
    // Home's Today banner keeps proficient studied rows to show a finished lesson as done; the calendar hides them.
    const includeStudiedProficient = url.searchParams.get("studied") === "all";
    const calendar = calendarInRange(plan, from, to, { includeStudiedProficient });
    calendar.classes = calendar.classes.map((c) => {
      const status = lessonStatus(
        store,
        { goalId: c.goalId, goalSlug: c.goalSlug, conceptId: c.conceptId, status: c.status },
        { ...(deps.preparer ? { preparer: deps.preparer } : {}), config, due: due.has(`${c.goalId}:${c.conceptId}`), now, budgetReached },
      );
      return status ? { ...c, lesson: status } : c;
    });
    sendJson(res, 200, { from, to, calendar });
    return true;
  }
  if (path === "/api/calendar/preview") {
    if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    const body = PreviewBody.parse(await readJsonBody(req));
    const { from, to } = rangeDefault(store, body.from ?? null, body.to ?? null);
    const learner = store.currentLearner()!;
    const changes = cleanChanges(body.changes);
    const today = localToday(learner.timezone);
    for (const day of Object.values(changes.chosen ?? {})) if (day) validateChosenDay(learner, day, today);
    const preview = previewCalendar(store, { chosen: storedChosen(store, learner), now }, changes);
    sendJson(res, 200, {
      from,
      to,
      preview: { plan: calendarInRange(preview.plan, from, to), moved: preview.moved, breaks: preview.breaks },
    });
    return true;
  }
  if (path === "/api/calendar/chosen") {
    if (method !== "PUT") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    const body = SetChosenBody.parse(await readJsonBody(req));
    const learner = store.currentLearner();
    if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
    let concept;
    let goal;
    try {
      ({ concept, goal } = store.conceptWithGoal(body.conceptId));
    } catch (err) {
      if (err instanceof StateError) throw new HttpError(404, "not_found", err.message);
      throw err;
    }
    if (goal.learnerId !== learner.id) throw new HttpError(404, "not_found", "Concept not found.");
    if (concept.optional || concept.sameAs || concept.subgoal || concept.big || atLeastProficient(concept.status)) {
      throw new HttpError(409, "conflict", "This lesson can't be moved: it isn't a class still ahead.");
    }
    const today = localToday(learner.timezone);
    const day: ChosenDay = { date: body.date, start: body.start ?? null, minutes: body.minutes ?? null };
    validateChosenDay(learner, day, today);
    const preview = previewCalendar(store, { chosen: storedChosen(store, learner), now }, { chosen: { [body.conceptId]: day } });
    if (preview.plan.issues.some((i) => i.kind === "chosen_refused" && i.conceptId === body.conceptId)) {
      throw new HttpError(409, "conflict", "This goal is strict: that day is before what this lesson builds on ends.");
    }
    const chosen = store.setChosenDay(body.conceptId, { date: body.date, start: body.start ?? null, minutes: body.minutes ?? null });
    sendJson(res, 200, { ok: true, chosen });
    return true;
  }
  if (method !== "DELETE") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  await readJsonBody(req).catch(() => ({}));
  const conceptId = decodeURIComponent(clearChosen![1]!);
  const learner = store.currentLearner();
  if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
  try {
    const { goal } = store.conceptWithGoal(conceptId);
    if (goal.learnerId !== learner.id) throw new HttpError(404, "not_found", "Concept not found.");
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(404, "not_found", err.message);
    throw err;
  }
  store.clearChosenDay(conceptId);
  sendJson(res, 200, { ok: true });
  return true;
}

/**
 * `/api/study-plan` (CAL14): GET the study times and every course's share of them; `PUT { slots, courses }` keeps both
 * together; `POST /api/study-plan/preview` with the same body says when each course would be done, and keeps nothing.
 */
export async function handleStudyPlan(deps: CalendarDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (path !== "/api/study-plan" && path !== "/api/study-plan/preview") return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "The calendar isn't available.");
  const method = req.method ?? "GET";
  const allowed = path === "/api/study-plan" ? ["GET", "PUT"] : ["POST"];
  if (!allowed.includes(method)) throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  const learner = store.currentLearner();
  if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
  const options = { chosen: storedChosen(store, learner), now: deps.now?.() ?? new Date() };
  if (method === "GET") {
    sendJson(res, 200, { slots: learner.slots, courses: courseLoads(store, learner.id, options) });
    return true;
  }
  const body = StudyPlanBody.parse(await readJsonBody(req));
  try {
    const courses = checkCourses(store, learner.id, body.courses);
    if (method === "POST") {
      sendJson(res, 200, { courses: courseLoads(store, learner.id, options, { slots: body.slots, courses }) });
      return true;
    }
    const saved = store.saveStudyPlan(learner.id, body.slots, body.courses);
    // Study times and hours a week show up in the goals' files.
    const home = deps.home ?? openmenteHome();
    for (const g of store.listGoals()) await writeGoalWorkspace(store, home, g.id);
    sendJson(res, 200, { slots: saved.slots });
    return true;
  } catch (err) {
    classToHttp(err);
  }
}

/** StateError to the HTTP status its kind means. */
function classToHttp(err: unknown): never {
  if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400, err.code, err.message);
  throw err;
}

/** The current learner's concept and goal, for a class route. */
function classTarget(store: Store, conceptId: string): { goal: Goal; concept: ReturnType<Store["conceptWithGoal"]>["concept"]; learner: Learner } {
  const learner = store.currentLearner();
  if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
  let found;
  try {
    found = store.conceptWithGoal(conceptId);
  } catch (err) {
    classToHttp(err);
  }
  if (found.goal.learnerId !== learner.id) throw new HttpError(404, "not_found", "Concept not found.");
  return { ...found, learner };
}

/** The time a planned class has: its study time on its days, stopping at the earliest date it is needed for (CAL4). */
function classTiming(store: Store, learner: Learner, goal: Goal, conceptId: string) {
  const plan = planCalendar(store, { chosen: storedChosen(store, learner) });
  const pc = plan.classes.find((c) => c.status === "planned" && c.conceptId === conceptId);
  if (!pc) return null;
  const today = localToday(learner.timezone);
  const neededFor = (pc.neededFor ?? []).filter((n) => n.date >= today);
  const earliest = neededFor.length ? neededFor.map((n) => n.date).sort()[0]! : null;
  const days = pc.days;
  const availableMinutes = days.filter((d) => earliest === null || d.date <= earliest).reduce((sum, d) => sum + d.minutes, 0);
  return { minutes: pc.minutes, availableMinutes, days, neededFor, late: pc.late, goalId: goal.id };
}

/**
 * `/api/calendar/class/:conceptId` (CAL4): what the class teaches, its hours, the time it has, whether its goals were
 * given, old lessons to be made again, what fitting it to its time costs, and whether a change can be undone.
 * `POST …/fit` has the tutor propose goals for the hours (a model call, cost estimated first);
 * `POST …/apply` keeps new goals, hours, length and an optional second class; `POST …/undo` puts the old ones back.
 */
async function handleClassRoute(deps: CalendarDeps, store: Store, req: IncomingMessage, res: ServerResponse, method: string, conceptId: string, action: string | undefined): Promise<void> {
  const home = deps.home ?? openmenteHome();
  try {
    const { goal, concept, learner } = classTarget(store, conceptId);
    if (!action) {
      if (method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const timing = classTiming(store, learner, goal, concept.id);
      const oldLessons = oldLessonsCount(store, goal.id, concept.id);
      const config = await loadConfig(home);
      const model = chainFor(config, "tutor")[0] ?? null;
      const ectx = { db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices };
      const fitEstimate: Estimate | null = model
        ? await quickEstimate(() => estimateCalls(ectx, [{ purpose: "tutor", calls: [1, 1], among: "plain", extraInput: 700 }]))
        : null;
      const remakeEstimate: Estimate | null =
        oldLessons > 0 && model
          ? await quickEstimate(() =>
              estimateCalls(ectx, [
                { purpose: "lesson", calls: [1, 1] },
                { purpose: "practice", calls: [1, 1] },
                { purpose: "checks", calls: [1, 1] },
              ]),
            )
          : null;
      const undo = classUndo(store, concept.id);
      const configNow = config;
      const now = deps.now?.() ?? new Date();
      const due = dueClasses(store, learner.id, now, configNow, planCalendar(store, { chosen: storedChosen(store, learner), now }));
      const budgetReached = budgetStatus(store.db, configNow, store.budgetTimezone(), now).state === "reached";
      const status = lessonStatus(
        store,
        { goalId: goal.id, goalSlug: goal.slug, conceptId: concept.id, status: "planned" },
        { ...(deps.preparer ? { preparer: deps.preparer } : {}), config: configNow, due: due.has(`${goal.id}:${concept.id}`), now, budgetReached },
      );
      sendJson(res, 200, {
        class: {
          conceptId: concept.id,
          title: concept.title,
          masteryCriteria: concept.masteryCriteria,
          estHours: concept.estHours,
          lessonLength: concept.lessonLength,
          autoLength: concept.autoLength,
          goalId: goal.id,
          goalSlug: goal.slug,
          goalStatement: goal.statement,
          goalKind: goal.kind,
          mode: goal.mode,
          language: goal.language,
          status: concept.status,
          started: conceptStarted(store, goal.id, concept.id),
          hasWork: conceptHasWork(store, concept.id),
          given: givenGoalFlag(store, goal.id, concept.id),
          ...(status ? { lesson: status } : {}),
        },
        time: timing,
        prepared: { oldLessons, remakeEstimate },
        fit: model ? { estimate: fitEstimate, model } : null,
        undo: undo
          ? {
              previousMasteryCriteria: undo.previousMasteryCriteria,
              previousEstHours: undo.previousEstHours,
              previousLessonLength: undo.previousLessonLength,
              addedConceptId: undo.addedConceptId,
            }
          : null,
      });
      return;
    }
    if (action === "fit") {
      if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      if (!deps.streamer) throw new HttpError(503, "state_unavailable", "The tutor isn't available.");
      const body = FitBody.parse(await readJsonBody(req));
      const config = await loadConfig(home);
      if (!config.models.primary || !chainFor(config, "tutor").length) throw new HttpError(409, "no_model", "Connect a model first.");
      const timing = classTiming(store, learner, goal, concept.id);
      const available = timing?.availableMinutes;
      const targetHours = body.hours ?? Math.max(0.1, (available && available > 0 ? available / 60 : (concept.estHours ?? 1)));
      const reply = await withUsage({ goalId: goal.id }, () => proposeClassFit({ streamer: deps.streamer!, config }, store, concept.id, targetHours));
      sendJson(res, 200, { proposal: reply.proposal, model: reply.model, targetHours: Math.round(targetHours * 10) / 10 });
      return;
    }
    if (action === "apply") {
      if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const body = ApplyBody.parse(await readJsonBody(req));
      const result = applyClassFit(store, new Date().toISOString(), concept.id, { ...body, secondClass: body.secondClass ?? null });
      await writeGoalWorkspace(store, home, goal.id);
      void deps.fields?.prepare();
      sendJson(res, 200, { ok: true, ...result, goalSlug: goal.slug, undo: classUndo(store, concept.id) });
      return;
    }
    if (action === "undo") {
      if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      await readJsonBody(req);
      const result = undoClassFit(store, new Date().toISOString(), concept.id);
      await writeGoalWorkspace(store, home, goal.id);
      void deps.fields?.prepare();
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  } catch (err) {
    if (err instanceof HttpError) throw err;
    classToHttp(err);
  }
}
