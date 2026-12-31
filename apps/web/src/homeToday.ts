import type { CalendarClass, CalendarEvent, CalendarPlan, ConceptView, GoalSummary, SessionState } from "./api.ts";

export interface TodayClass {
  key: string;
  goalSlug: string;
  goalStatement: string;
  conceptId: string | null;
  title: string;
  start: string | null;
  minutes: number;
  done: boolean;
  locked: boolean;
}

export interface TodayEvent {
  key: string;
  kind: "homework" | "exam";
  date: string;
  title: string;
  goalSlug: string;
  goalStatement: string;
}

/** A class still ahead on today's date, and a studied class on it (CAL5): planned classes first, studied ones marked done. */
export function todaysClasses(
  plan: CalendarPlan | null,
  today: string,
  activeSlugs: ReadonlySet<string>,
  sessions: ReadonlyMap<string, SessionState | null> = new Map(),
): TodayClass[] {
  if (!plan) return [];
  const studied = plan.classes.filter(
    (c) => c.status === "studied" && activeSlugs.has(c.goalSlug) && c.days.some((d) => d.date === today),
  );
  const isActive = (c: CalendarClass): boolean => {
    const state = sessions.get(c.goalSlug);
    const s = state?.session;
    if (s && s.status === "active" && (s.id === c.sessionId || (!!c.conceptId && s.blueprint.focus?.conceptId === c.conceptId))) return true;
    return !!c.conceptId && (state?.parked ?? []).some((p) => p.status === "active" && p.conceptId === c.conceptId);
  };
  const doneConcepts = new Set(
    studied
      .filter((c) => !isActive(c))
      .map((c) => c.conceptId)
      .filter((id): id is string => !!id),
  );
  // A lesson under way (or set aside) isn't done: its planned class (or its started one) offers Continue.
  const activeConcepts = new Set<string>();
  for (const [slug, state] of sessions) {
    if (!slug) continue;
    const s = state?.session;
    if (s?.status === "active") {
      const id = s.blueprint.focus?.conceptId;
      if (id) activeConcepts.add(`${slug}:${id}`);
    }
    for (const p of state?.parked ?? []) if (p.status === "active") activeConcepts.add(`${slug}:${p.conceptId}`);
  }
  const out: TodayClass[] = [];
  for (const c of plan.classes) {
    if (c.status !== "planned" || !activeSlugs.has(c.goalSlug)) continue;
    const todayDays = c.days.filter((d) => d.date === today);
    if (!todayDays.length) continue;
    out.push({
      key: `class:${c.id}`,
      goalSlug: c.goalSlug,
      goalStatement: c.goalStatement,
      conceptId: c.conceptId,
      title: c.title,
      start: todayDays.find((d) => d.start)?.start ?? null,
      minutes: todayDays.reduce((sum, d) => sum + d.minutes, 0),
      done: !!c.conceptId && doneConcepts.has(c.conceptId) && !activeConcepts.has(`${c.goalSlug}:${c.conceptId}`),
      locked: c.locked === true,
    });
  }
  for (const c of studied) {
    if (c.conceptId && out.some((o) => o.conceptId === c.conceptId && o.goalSlug === c.goalSlug)) continue;
    const todayDays = c.days.filter((d) => d.date === today);
    const active = isActive(c);
    out.push({
      key: active ? `active:${c.sessionId}` : `studied:${c.id}`,
      goalSlug: c.goalSlug,
      goalStatement: c.goalStatement,
      conceptId: c.conceptId,
      title: c.title,
      start: todayDays.find((d) => d.start)?.start ?? null,
      minutes: todayDays.reduce((sum, d) => sum + d.minutes, 0),
      done: !active,
      locked: c.locked === true,
    });
  }
  return out.sort((a, b) => (a.start ?? "24:00").localeCompare(b.start ?? "24:00") || a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
}

/** Homework due and exams on today's date (CAL5). */
export function todaysEvents(plan: CalendarPlan | null, today: string): TodayEvent[] {
  if (!plan) return [];
  return plan.events
    .filter((e): e is CalendarEvent & { kind: "homework" | "exam" } => e.date === today && (e.kind === "homework" || e.kind === "exam"))
    .map((e) => ({ key: `event:${e.id}`, kind: e.kind, date: e.date, title: e.title, goalSlug: e.goalSlug, goalStatement: e.goalStatement }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
}

/** The next planned class after today, from the calendar range read (CAL5). */
export function nextClassAfter(plan: CalendarPlan | null, today: string): { title: string; goalStatement: string; date: string; start: string | null } | null {
  if (!plan) return null;
  let best: { title: string; goalStatement: string; date: string; start: string | null; key: string } | null = null;
  for (const c of plan.classes) {
    if (c.status !== "planned") continue;
    const next = c.days.find((d) => d.date > today);
    if (!next) continue;
    if (
      !best ||
      next.date.localeCompare(best.date) < 0 ||
      (next.date === best.date && (next.start ?? "24:00").localeCompare(best.start ?? "24:00") < 0) ||
      (next.date === best.date && (next.start ?? "") === (best.start ?? "") && c.title.localeCompare(best.title) < 0)
    ) {
      best = { title: c.title, goalStatement: c.goalStatement, date: next.date, start: next.start, key: c.id };
    }
  }
  return best ? { title: best.title, goalStatement: best.goalStatement, date: best.date, start: best.start } : null;
}

/** Goal slugs in the order of their first class today (for putting their cards first, CAL5). */
export function todayGoalOrder(classes: readonly TodayClass[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of classes) {
    if (seen.has(c.goalSlug)) continue;
    seen.add(c.goalSlug);
    out.push(c.goalSlug);
  }
  return out;
}

/** The cards of courses with a class today first, in the same order; the others keep theirs (CAL5). */
export function orderCardsByToday<T extends { goal: { slug: string } }>(cards: readonly T[], classes: readonly TodayClass[]): T[] {
  const order = todayGoalOrder(classes);
  return cards.slice().sort((a, b) => {
    const ia = order.indexOf(a.goal.slug);
    const ib = order.indexOf(b.goal.slug);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return 0;
  });
}

/** "5:00 PM" from a local HH:MM. */
export function clockText(start: string | null): string {
  if (!start) return "";
  const [h, m] = start.split(":").map(Number) as [number, number];
  const d = new Date(2000, 0, 1, h, m);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** "5 PM", or "5:30 PM" when it isn't on the hour: for the calendar's narrow columns. */
export const clockShort = (start: string): string => clockText(start).replace(/:00(?=\s?[AP]M)/i, "");

/** "1 h" or "45 min" for a class's length. */
export function lengthText(minutes: number): string {
  if (!minutes) return "";
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${minutes} min`;
}

/** "Saturday at 10:00 AM" for a next class. */
export function nextWhenText(date: string, start: string | null): string {
  const d = new Date(`${date}T12:00:00`);
  const day = d.toLocaleDateString(undefined, { weekday: "long" });
  return start ? `${day} at ${clockText(start)}` : day;
}

export type ClassAction =
  | { kind: "start"; label: "Start" | "Continue" }
  | { kind: "done" }
  | { kind: "cannot"; reason: string };

/**
 * What can be done for a class in today's banner (CAL5): start or continue it where the lesson can be opened; say why
 * where it can't. The second class of a course waits for the first to be finished or set aside.
 */
export function classAction(
  entry: TodayClass,
  info: {
    mode?: "relaxed" | "strict" | null;
    conceptStatus?: string | null;
    gatedBy?: string | null;
    currentSessionStatus?: string | null;
    currentSessionConceptId?: string | null;
    /** Concepts with an active lesson set aside in the goal (parked): still continued. */
    parkedActiveConceptIds?: readonly string[];
    earlierPending?: boolean;
  },
): ClassAction {
  if (entry.done) return { kind: "done" };
  if (!entry.conceptId) return { kind: "cannot", reason: "This topic has no lesson to start yet." };
  // Strict goals keep their locks; a relaxed goal may study a locked concept (CAL3). With the goal unread, a locked
  // class stays blocked rather than offered.
  if ((entry.locked && info.mode !== "relaxed") || (info.mode === "strict" && info.conceptStatus === "locked")) {
    const reason =
      info.mode == null
        ? "This lesson may still be locked: its course couldn’t be read just now."
        : info.gatedBy
          ? `Pass the “${info.gatedBy}” checkpoint first.`
          : "Master what it builds on first.";
    return { kind: "cannot", reason };
  }
  const parkedHere = !!info.parkedActiveConceptIds?.includes(entry.conceptId);
  const currentHere = parkedHere || (info.currentSessionConceptId === entry.conceptId && (info.currentSessionStatus === "active" || info.currentSessionStatus === "ready"));
  if (info.earlierPending && !currentHere) return { kind: "cannot", reason: "Finish or set aside the earlier class today first." };
  const continuing = parkedHere ? true : currentHere ? info.currentSessionStatus === "active" : info.conceptStatus === "in_progress";
  return { kind: "start", label: continuing ? "Continue" : "Start" };
}

/**
 * A course card's lesson (CAL5): its current lesson (an active or fresh ready session), else its first class today not
 * yet done, else the roadmap's next. A strict goal's locked concept isn't offered: its next usable lesson is.
 */
export function cardLessonFor(
  summary: GoalSummary,
  sessionState: SessionState | null | undefined,
  classes: readonly TodayClass[],
  fallback: ConceptView | null,
): ConceptView | null {
  const mode = summary.goal.mode;
  const live = sessionState?.session;
  const liveSession = live && (live.status === "active" || (live.status === "ready" && live.fresh)) ? live : null;
  const currentId = liveSession?.blueprint.focus?.conceptId;
  const current = currentId ? summary.concepts.find((c) => c.id === currentId) : undefined;
  const usableCurrent = current && !(mode === "strict" && current.status === "locked") ? current : null;
  const firstToday = classes.find((c) => c.goalSlug === summary.goal.slug && !c.done);
  const todayConcept = firstToday?.conceptId ? summary.concepts.find((c) => c.id === firstToday.conceptId) : undefined;
  const usableToday = todayConcept && !(mode === "strict" && (todayConcept.status === "locked" || firstToday!.locked)) ? todayConcept : null;
  return usableCurrent ?? usableToday ?? fallback;
}
