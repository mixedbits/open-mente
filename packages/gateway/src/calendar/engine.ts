import { PRACTICE_OVERHEAD } from "../planner/timefit.ts";
import { atLeastProficient } from "../state/mastery.ts";
import { courseDaysForLearner } from "./course-days.ts";
import type { ConceptView, Goal, Learner, Slot, Store } from "../state/store.ts";

/**
 * The scheduling engine (CAL1, DESIGN §13o, D211): code gives every class still ahead a planned date from the
 * learner's study times, each goal's weekly hours, the hours each lesson takes and the roadmap's order. Nothing is
 * stored: a missed day, a finished class or a changed study time moves the rest by itself. No model is called, and
 * the same input always gives the same answer.
 */

export const DAY_MS = 86_400_000;
/** How far ahead the engine will lay study times out (about five years); anything left then is reported, not dropped. */
export const MAX_PLAN_DAYS = 366 * 5;
/** A class whose concept has no hours yet still takes at least this much study time. */
export const DEFAULT_CLASS_HOURS = 1;

export interface CalendarDay {
  /** Local calendar day, YYYY-MM-DD in the learner's time zone. */
  date: string;
  /** Local wall-clock start, HH:MM; null for a big topic waiting to be planned (CAL1 rule 5). */
  start: string | null;
  minutes: number;
}

/** What a planned class misses: an exam, a due date or its goal's deadline it is needed for. */
export interface ClassMiss {
  kind: "exam" | "due" | "deadline";
  /** The external event's id; null for a goal's deadline or a homework with no event row. */
  id: number | null;
  /** The homework assignment, when the date is one. */
  assignmentId?: number;
  title: string;
  /** The date it was needed by (YYYY-MM-DD local). */
  date: string;
  daysLate: number;
}

/** What a class is needed for by a given date (CAL4): an exam, a due date or its goal's deadline. */
export interface CalendarNeededFor {
  kind: "exam" | "due" | "deadline";
  id: number | null;
  assignmentId?: number;
  title: string;
  date: string;
}

export interface CalendarClass {
  kind: "class";
  id: string;
  conceptId: string | null;
  title: string;
  masteryCriteria: string | null;
  /** The hours the lesson needs (before the practice overhead and time already studied). */
  hours?: number | null;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  status: "planned" | "studied" | "to_plan";
  /** Planned length in minutes (the time fit adds PRACTICE_OVERHEAD); null for a big topic still to be planned. */
  minutes: number | null;
  days: CalendarDay[];
  /** What a planned class misses; empty for studied classes and one to be planned. */
  late: ClassMiss[];
  /** The given dates this class is needed for (CAL4). */
  neededFor?: CalendarNeededFor[];
  /** A chosen day placed before what the class builds on (a relaxed goal): the lesson may still be locked. */
  locked?: boolean;
  /** The day the learner chose for this class (CAL3), when it is today or later. */
  chosen?: ChosenDay;
  /** The day the course file gives this class (CAL6), when it is today or later. */
  courseDay?: string;
  /** For a studied class, the lesson's id. */
  sessionId?: string;
  /** A studied class of a concept already proficient or mastered: kept by planCalendar for Home, hidden by calendarInRange (CAL10). */
  hideOnCalendar?: boolean;
}

export interface CalendarEvent {
  kind: "homework" | "exam" | "due" | "deadline";
  id: string;
  /** Local calendar day, YYYY-MM-DD. */
  date: string;
  title: string;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  assignmentId?: number;
  eventId?: number;
  conceptId?: string | null;
}

/** A way to fix what doesn't fit. The engine applies none of them by itself. */
export interface FixWay {
  kind: "more_study_time" | "move_class" | "less_in_lesson";
  description: string;
  conceptId?: string;
  goalId?: string;
  /** For more_study_time: extra minutes per week that would clear it (when code can tell). */
  minutesPerWeek?: number;
}

export interface CalendarIssue {
  kind: "late_class" | "no_study_times" | "overcommitted" | "beyond_horizon" | "chosen_refused" | "chosen_missed";
  conceptId?: string;
  classId?: string;
  title?: string;
  goalId?: string;
  goalSlug?: string;
  goalStatement?: string;
  /** The class's last planned day. */
  date?: string;
  neededFor?: { kind: "exam" | "due" | "deadline"; id: number | null; assignmentId?: number; title: string; date: string };
  daysLate?: number;
  /** Active goals that still have classes ahead, for no_study_times / beyond_horizon. */
  goals?: { id: string; slug: string; statement: string }[];
  /** Minutes a week the active goals ask for, and the study times hold, for overcommitted. */
  requiredWeeklyMinutes?: number;
  availableWeeklyMinutes?: number;
  /** Ways to fix this issue. */
  ways: FixWay[];
}

export interface CalendarPlan {
  generatedAt: string;
  timezone: string;
  /** Every planned, studied and to-be-planned class of the learner shown (all goals, all dates). */
  classes: CalendarClass[];
  /** Given dates: homework due, exams, other due dates and goal deadlines of active goals. */
  events: CalendarEvent[];
  issues: CalendarIssue[];
}

/** A day the learner chose for a class (CAL3); start and minutes are given on a day with no study time. */
export interface ChosenDay {
  date: string;
  start?: string | null;
  minutes?: number | null;
}

/** A change asked before it is kept (CAL1 "what if"): other study times, lesson hours or a chosen day. */
export interface CalendarChanges {
  /** Study times to use instead of the learner's own. */
  slots?: readonly Slot[];
  /** A lesson's hours to use instead of its concept's, by concept id. */
  hours?: Readonly<Record<string, number>>;
  /** A class moved to a day of the learner's choosing; null takes the choice back. */
  chosen?: Readonly<Record<string, ChosenDay | null>>;
  /** A course's hours a week to use instead of its own, by goal id; 0 pauses it with its sub-goals (CAL14). */
  courses?: Readonly<Record<string, number>>;
}

export interface CalendarOptions {
  learnerId?: string;
  now?: Date;
  // A class's own day given by its goal's source (CAL6): the engine lays it out there without a time of day when none.
  /** Course class days, by concept id (a learner's chosen day wins). */
  courseDays?: Readonly<Record<string, string>>;
  /** Days the learner chose, already kept (CAL3). */
  chosen?: Readonly<Record<string, ChosenDay>>;
  changes?: CalendarChanges;
}

/** What a move would break (CAL3): before what the class builds on, after a date it is needed for, or refused in a strict goal. */
export interface MoveBreak {
  kind: "before_prerequisite" | "late" | "refused";
  conceptId: string;
  title: string;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  /** The date of the date given (exam, due date or deadline), for a late break. */
  date?: string;
  daysLate?: number;
  neededFor?: ClassMiss;
  message: string;
}

export interface CalendarPreview {
  plan: CalendarPlan;
  /** Classes whose days or length changed from the plan as things are now. */
  moved: {
    conceptId: string;
    title: string;
    goalId: string;
    goalSlug: string;
    goalStatement: string;
    from: CalendarDay[];
    to: CalendarDay[];
    fromMinutes: number | null;
    toMinutes: number | null;
  }[];
  /** What the move breaks for the class asked for: built on before it ends, needed before it is done, or refused. */
  breaks: MoveBreak[];
}

/** A local wall-clock reader for one time zone, with daylight saving included. */
function clockFor(timezone: string) {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  }
  const parts = (t: number): Record<string, string> => Object.fromEntries(fmt.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  const dateOf = (t: number): string => {
    const p = parts(t);
    return `${p.year}-${p.month}-${p.day}`;
  };
  /** The UTC instant of a local wall-clock time (two passes, so it is right across DST changes). */
  const utcOf = (date: string, start: string): Date => {
    const [y, m, d] = date.split("-").map(Number) as [number, number, number];
    const [hh, mm] = start.split(":").map(Number) as [number, number];
    const wall = Date.UTC(y, m - 1, d, hh, mm);
    let t = wall;
    for (let i = 0; i < 2; i++) {
      const p = parts(t);
      t += wall - Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour! % 24, +p.minute!);
    }
    return new Date(t);
  };
  const dayParts = (t: number): { date: string; start: string } => {
    const p = parts(t);
    const hour = String(+p.hour! % 24).padStart(2, "0");
    return { date: `${p.year}-${p.month}-${p.day}`, start: `${hour}:${p.minute}` };
  };
  return { dateOf, utcOf, dayParts };
}

const parseDate = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};
const addDays = (date: string, n: number): string => new Date(parseDate(date) + n * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (date: string): number => new Date(parseDate(date)).getUTCDay();
const minutesOf = (start: string): number => {
  const [h, m] = start.split(":").map(Number) as [number, number];
  return h * 60 + m;
};
const daysBetween = (later: string, earlier: string): number => Math.round((parseDate(later) - parseDate(earlier)) / DAY_MS);
/** The start of the local Sunday–Saturday week a local date falls in. */
const weekKey = (date: string): string => addDays(date, -weekdayOf(date));

interface Constraint {
  kind: "exam" | "due" | "deadline";
  id: number | null;
  assignmentId?: number;
  title: string;
  date: string;
  /** For an exam or due date: the concept ids it covers. */
  scope?: Set<string>;
  /** For a deadline: the goals whose classes it covers (and the sub-goals under them). */
  goalIds?: Set<string>;
}

interface WorkingClass {
  kind: "class" | "to_plan";
  ownerGoalId: string;
  conceptId: string;
  title: string;
  masteryCriteria: string;
  scopeIds: string[];
  prereqs: string[];
  /** The class's goal and the goals above it (a sub-goal's lesson for its top goal's hours and deadline). */
  ancestorGoalIds: string[];
  /** A lesson started or in progress comes first in its goal, even before a prerequisite not yet done. */
  forceReady: boolean;
  minutes: number;
  remaining: number;
  days: { date: string; start: string | null; minutes: number }[];
  plannedEnd: number | null;
  chosen: ChosenDay | null;
  /** The day the course file gives the class (CAL6); today or later only. */
  courseDay: string | null;
  /** The day the learner chose as given, kept even when the choice is let go or refused. */
  originalChosen: ChosenDay | null;
  /** The chosen day was let go because its day or time had passed, not refused for a strict prerequisite. */
  chosenExpired?: boolean;
  matches: Constraint[];
  placeholderDate?: string;
}

interface Unit {
  root: Goal;
  weeklyMinutes: number;
  classes: WorkingClass[];
  next: number;
  usedByWeek: Map<string, number>;
}

interface Risk {
  date: string;
  constraint: Constraint;
}

/** How long a session's class was: its recorded start to end, else the lesson's planned minutes. */
function sessionMinutes(startedAt: string, endedAt: string | null, blueprint: unknown): number {
  if (endedAt) {
    const diff = (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 60_000;
    if (Number.isFinite(diff) && diff > 0) return Math.round(diff);
  }
  const minutes = (blueprint as { minutes?: unknown } | null)?.minutes;
  return typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : 0;
}

function parseBlueprint(text: string): { focus?: { conceptId?: string; title?: string } | null; minutes?: number } | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as { focus?: { conceptId?: string; title?: string } | null; minutes?: number }) : null;
  } catch {
    return null;
  }
}

function parseScope(text: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(text);
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

const intersects = (a: readonly string[], b: ReadonlySet<string>): boolean => a.some((id) => b.has(id));

function matchesClass(c: WorkingClass, k: Constraint): boolean {
  if (k.kind === "deadline") {
    if (!k.goalIds) return false;
    return c.ancestorGoalIds.some((g) => k.goalIds!.has(g));
  }
  return !!k.scope && intersects(c.scopeIds, k.scope);
}

/** The goals with the courses' hours asked for (CAL14): a course at 0 is paused, and its sub-goals go with it. */
function withCourseHours(goals: Goal[], courses: Readonly<Record<string, number>> | undefined): Goal[] {
  if (!courses) return goals;
  const byId = new Map(goals.map((g) => [g.id, g]));
  const rootOf = (g: Goal): Goal => {
    let at = g;
    for (const seen = new Set([g.id]); at.parentGoalId && !seen.has(at.parentGoalId) && byId.has(at.parentGoalId); seen.add(at.id)) at = byId.get(at.parentGoalId)!;
    return at;
  };
  return goals.map((g) => {
    const hours = courses[rootOf(g).id];
    if (hours === undefined || (g.status !== "active" && g.status !== "paused")) return g;
    return { ...g, status: hours > 0 ? "active" : "paused", weeklyHours: g.parentGoalId || hours <= 0 ? g.weeklyHours : hours };
  });
}

/** Show every class of a known input; `calendarInRange` cuts what a page asks for. */
function planCalendarWith(store: Store, options: CalendarOptions, withFixes: boolean): CalendarPlan {
  const now = options.now ?? new Date();
  const learner: Learner = options.learnerId ? store.getLearner(options.learnerId) : (store.currentLearner() ?? (() => {
    throw new Error("No learner profile.");
  })());
  const tz = learner.timezone;
  const clock = clockFor(tz);
  const today = clock.dateOf(now.getTime());
  const nowMs = now.getTime();
  const courseDays = options.courseDays ?? courseDaysForLearner(store, learner.id, true);

  const chosenMap = new Map<string, ChosenDay>();
  for (const [conceptId, day] of Object.entries(options.chosen ?? {})) chosenMap.set(conceptId, day);
  for (const [conceptId, day] of Object.entries(options.changes?.chosen ?? {})) {
    if (day === null) chosenMap.delete(conceptId);
    else chosenMap.set(conceptId, day);
  }
  // A chosen day that has passed is let go (the class is planned again); it is reported once below if it was missed.
  const pastChosen: { conceptId: string; day: ChosenDay }[] = [];
  for (const [conceptId, day] of chosenMap) {
    if (day.date >= today) continue;
    pastChosen.push({ conceptId, day });
    chosenMap.delete(conceptId);
  }

  const hoursOverride = options.changes?.hours ?? {};
  const slots = (options.changes?.slots ?? learner.slots)
    .map((s) => ({ weekday: s.weekday, start: s.start, minutes: s.minutes }))
    .sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  const minSlotMinutes = slots.length ? Math.min(...slots.map((s) => s.minutes)) : 0;

  const goals = withCourseHours(store.goalsOf(learner.id), options.changes?.courses);
  const goalsById = new Map(goals.map((g) => [g.id, g]));
  const goalsBySlug = new Map(goals.map((g) => [g.slug, g]));
  const conceptsByGoal = new Map<string, ConceptView[]>();
  const allConcepts = new Map<string, ConceptView>();
  const goalOfConcept = new Map<string, Goal>();
  for (const g of goals) {
    const cs = store.concepts(g.id);
    conceptsByGoal.set(g.id, cs);
    for (const c of cs) {
      allConcepts.set(c.id, c);
      goalOfConcept.set(c.id, g);
    }
  }
  const activeGoals = goals.filter((g) => g.status === "active" && !g.space);
  const activeGoalIds = new Set(activeGoals.map((g) => g.id));
  const coveredByGoal = new Map<string, string[]>();
  for (const r of store.db.all<{ id: string; covered_by: string }>(
    "SELECT c.id, c.covered_by FROM concepts c JOIN goals g ON g.id = c.goal_id WHERE g.learner_id = ? AND c.covered_by IS NOT NULL",
    learner.id,
  )) {
    const list = coveredByGoal.get(r.covered_by) ?? [];
    list.push(r.id);
    coveredByGoal.set(r.covered_by, list);
  }
  // A strict goal's milestones, by title: a gated concept waits until the milestone before it is done (passed).
  const milestoneConcepts = new Map<string, Map<string, string[]>>();
  for (const r of store.db.all<{ goal_id: string; title: string; concept_id: string }>(
    `SELECT m.goal_id, m.title, mc.concept_id FROM milestones m JOIN milestone_concepts mc ON mc.milestone_id = m.id
      ORDER BY m.position, mc.rowid`,
  )) {
    const byTitle = milestoneConcepts.get(r.goal_id) ?? new Map<string, string[]>();
    const list = byTitle.get(r.title) ?? [];
    list.push(r.concept_id);
    byTitle.set(r.title, list);
    milestoneConcepts.set(r.goal_id, byTitle);
  }

  // Sessions started (for the studied classes, and for the time already studied on a concept).
  const studiedRows = store.db.all<{ id: string; goal_id: string; started_at: string; ended_at: string | null; blueprint: string; status: string }>(
    `SELECT s.id, s.goal_id, s.started_at, s.ended_at, s.blueprint, s.status
       FROM sessions s JOIN goals g ON g.id = s.goal_id
      WHERE g.learner_id = ? AND COALESCE(g.space, 0) = 0 AND s.started_at IS NOT NULL
        AND json_extract(s.blueprint, '$.focus.conceptId') IS NOT NULL
      ORDER BY s.started_at, s.id`,
    learner.id,
  );
  const studiedByConcept = new Map<string, number>();
  for (const r of studiedRows) {
    if (r.status !== "active" && r.status !== "done") continue;
    const bp = parseBlueprint(r.blueprint);
    const cid = bp?.focus?.conceptId;
    if (!cid) continue;
    studiedByConcept.set(cid, (studiedByConcept.get(cid) ?? 0) + sessionMinutes(r.started_at, r.ended_at, bp));
  }
  // A chosen day that went by without its class being studied is let go and said to have been missed (CAL3).
  const missedChosen: { conceptId: string; title: string; goal: Goal; date: string }[] = [];
  const recordMissedChosen = (conceptId: string, date: string): void => {
    const concept = allConcepts.get(conceptId);
    const goal = goalOfConcept.get(conceptId);
    if (!concept || !goal || goal.status !== "active" || goal.space || atLeastProficient(concept.status)) return;
    if (missedChosen.some((m) => m.conceptId === conceptId && m.date === date)) return;
    const studiedThen = studiedRows.some((r) => {
      const bp = parseBlueprint(r.blueprint);
      return bp?.focus?.conceptId === conceptId && clock.dateOf(new Date(r.started_at).getTime()) === date;
    });
    if (studiedThen) return;
    missedChosen.push({ conceptId, title: concept.title, goal, date });
  };
  for (const past of pastChosen) recordMissedChosen(past.conceptId, past.day.date);

  // Assignments and given dates.
  const assignments = store.db.all<{ id: number; goal_id: string; concept_id: string | null; title: string; due: string | null }>(
    `SELECT a.id, a.goal_id, a.concept_id, a.title, a.due FROM assignments a JOIN goals g ON g.id = a.goal_id
      WHERE g.learner_id = ? ORDER BY a.id`,
    learner.id,
  );
  const assignmentsById = new Map(assignments.map((a) => [a.id, a]));
  const rawEvents = store.db.all<{ id: number; goal_id: string; kind: "exam" | "due"; title: string; at: string; scope: string; assignment_id: number | null }>(
    `SELECT e.id, e.goal_id, e.kind, e.title, e.at, e.scope_concept_ids AS scope, e.assignment_id
       FROM external_events e JOIN goals g ON g.id = e.goal_id
      WHERE g.learner_id = ? ORDER BY e.at, e.id`,
    learner.id,
  );
  const linkedEventByAssignment = new Map<number, number>();
  for (const e of rawEvents) if (e.assignment_id !== null) linkedEventByAssignment.set(e.assignment_id, e.id);

  const constraints: Constraint[] = [];
  const calendarEvents: CalendarEvent[] = [];
  for (const a of assignments) {
    const g = goalsById.get(a.goal_id);
    if (!g || !activeGoalIds.has(g.id) || !a.due) continue;
    const eventId = linkedEventByAssignment.get(a.id);
    calendarEvents.push({
      kind: "homework",
      id: `homework:${a.id}`,
      date: a.due,
      title: a.title,
      goalId: g.id,
      goalSlug: g.slug,
      goalStatement: g.statement,
      assignmentId: a.id,
      conceptId: a.concept_id,
      ...(eventId !== undefined ? { eventId } : {}),
    });
    constraints.push({ kind: "due", id: eventId ?? null, assignmentId: a.id, title: a.title, date: a.due, scope: new Set(a.concept_id ? [a.concept_id] : []) });
  }
  for (const r of rawEvents) {
    const g = goalsById.get(r.goal_id);
    if (!g || !activeGoalIds.has(g.id)) continue;
    // A course homework is shown once, by its assignment and its editable due date (D211).
    if (r.assignment_id !== null && assignmentsById.has(r.assignment_id)) continue;
    const kind = r.kind;
    calendarEvents.push({ kind, id: `event:${r.id}`, date: r.at, title: r.title, goalId: g.id, goalSlug: g.slug, goalStatement: g.statement, eventId: r.id });
    constraints.push({ kind, id: r.id, title: r.title, date: r.at, scope: parseScope(r.scope) });
  }
  for (const g of activeGoals) {
    if (!g.deadline) continue;
    calendarEvents.push({ kind: "deadline", id: `deadline:${g.id}`, date: g.deadline, title: g.statement, goalId: g.id, goalSlug: g.slug, goalStatement: g.statement });
    constraints.push({ kind: "deadline", id: null, title: g.statement, date: g.deadline, goalIds: new Set([g.id]) });
  }

  const currentConceptId = (goalId: string): string | null => {
    const active = store.db.get<{ id: string | null }>(
      `SELECT json_extract(blueprint, '$.focus.conceptId') AS id FROM sessions
        WHERE goal_id = ? AND status = 'active' AND started_at IS NOT NULL
          AND json_extract(blueprint, '$.focus.conceptId') IS NOT NULL
        ORDER BY started_at DESC, rowid DESC LIMIT 1`,
      goalId,
    )?.id;
    if (active) {
      const c = allConcepts.get(active);
      if (c && !c.optional && !c.sameAs && !atLeastProficient(c.status)) return active;
    }
    const cs = conceptsByGoal.get(goalId) ?? [];
    return cs.find((c) => c.status === "in_progress" && !c.optional && !c.sameAs && !atLeastProficient(c.status))?.id ?? null;
  };

  const gatePrereqsFor = (goalId: string, concept: ConceptView): string[] => {
    if (!concept.gatedBy) return [];
    return (milestoneConcepts.get(goalId)?.get(concept.gatedBy) ?? []).filter((id) => {
      if (id === concept.id) return false;
      const c = allConcepts.get(id);
      if (!c) return false;
      // An optional lesson isn't planned; a big topic or a sub-goal without a roadmap is a placeholder that stops the
      // roadmap there, so anything after it stays unplanned rather than holding forever.
      return !c.optional && !atLeastProficient(c.status);
    });
  };
  /** The roadmap's order with strict checkpoints' gates too, so a gated lesson is planned after its milestone. */
  const orderConcepts = (goalId: string, concepts: readonly ConceptView[], currentId: string | null): ConceptView[] => {
    const byId = new Map(concepts.map((c) => [c.id, c]));
    const original = new Map(concepts.map((c, i) => [c.id, i]));
    const indegree = new Map<string, number>();
    const nextOf = new Map<string, string[]>();
    for (const c of concepts) indegree.set(c.id, 0);
    for (const c of concepts) {
      const prereqs = new Set([...c.prereqs, ...gatePrereqsFor(goalId, c)]);
      for (const p of prereqs) {
        if (!byId.has(p) || p === c.id) continue;
        indegree.set(c.id, (indegree.get(c.id) ?? 0) + 1);
        const list = nextOf.get(p) ?? [];
        list.push(c.id);
        nextOf.set(p, list);
      }
    }
    const out: ConceptView[] = [];
    const left = new Set(concepts.map((c) => c.id));
    while (left.size) {
      let pick: string | null = null;
      for (const id of left) {
        if ((indegree.get(id) ?? 0) > 0) continue;
        if (pick === null || (original.get(id) ?? 0) < (original.get(pick) ?? 0)) pick = id;
      }
      if (pick === null) {
        // Defensive: a malformed cycle still gives every concept a place, in the roadmap's order.
        pick = [...left].sort((a, b) => (original.get(a) ?? 0) - (original.get(b) ?? 0))[0]!;
      }
      left.delete(pick);
      out.push(byId.get(pick)!);
      for (const to of nextOf.get(pick) ?? []) indegree.set(to, Math.max(0, (indegree.get(to) ?? 1) - 1));
    }
    if (currentId) {
      const idx = out.findIndex((c) => c.id === currentId);
      if (idx > 0) {
        const current = out[idx]!;
        const gateWait = gatePrereqsFor(goalId, current).some((id) => {
          const p = byId.get(id);
          return p && !atLeastProficient(p.status);
        });
        if (!gateWait) out.splice(idx, 1), out.unshift(current);
      }
    }
    return out;
  };

  const makeToPlan = (
    ownerGoalId: string,
    concept: ConceptView,
    prereqs: string[],
    scopeIds: string[],
    ancestorGoalIds: string[],
  ): WorkingClass => ({
    kind: "to_plan",
    ownerGoalId,
    conceptId: concept.id,
    title: concept.title,
    masteryCriteria: concept.masteryCriteria,
    scopeIds,
    prereqs,
    ancestorGoalIds,
    forceReady: false,
    minutes: 0,
    remaining: 0,
    days: [],
    plannedEnd: null,
    chosen: null,
    courseDay: null,
    originalChosen: null,
    matches: [],
  });

  const units: Unit[] = [];
  for (const root of activeGoals) {
    if (root.parentGoalId || root.kind === "maintenance") continue;
    if (!(conceptsByGoal.get(root.id) ?? []).length) continue; // no approved roadmap
    const classes: WorkingClass[] = [];
    let stopped = false;

    const visit = (
      goalId: string,
      gatePrereqs: string[],
      ancestorGoals: string[],
      aliasScope: string[],
      visited: Set<string>,
    ): boolean => {
      if (visited.has(goalId)) return false;
      const nextVisited = new Set(visited).add(goalId);
      const goal = goalsById.get(goalId);
      if (!goal) return false;
      const concepts = conceptsByGoal.get(goalId) ?? [];
      const currentId = currentConceptId(goalId);
      const ordered = orderConcepts(goalId, concepts, currentId);
      const goalCovered = coveredByGoal.get(goalId) ?? [];
      for (const concept of ordered) {
        if (concept.optional || concept.sameAs || atLeastProficient(concept.status)) continue;
        const inheritedPrereqs = [...new Set([...gatePrereqs, ...gatePrereqsFor(goalId, concept), ...concept.prereqs])];
        const scope = [...new Set([concept.id, ...aliasScope, ...goalCovered])];
        const ancestry = [goalId, ...ancestorGoals];
        if (concept.subgoal) {
          // Covered by a goal the learner already has (D96): it is planned there, by its own hours.
          if (concept.subgoal.shared) continue;
          if (!concept.subgoal.planned) {
            classes.push(makeToPlan(goalId, concept, inheritedPrereqs, scope, ancestry));
            return true;
          }
          const child = goalsBySlug.get(concept.subgoal.slug);
          if (!child || child.status !== "active" || child.space || child.kind === "maintenance") continue;
          if (!(conceptsByGoal.get(child.id) ?? []).length) {
            classes.push(makeToPlan(goalId, concept, inheritedPrereqs, scope, ancestry));
            return true;
          }
          // The broken-down topic is planned as the sub-goal's classes, in its place and out of the parent's hours (H2).
          const childStopped = visit(child.id, inheritedPrereqs, ancestry, scope, nextVisited);
          if (childStopped) return true;
          continue;
        }
        if (concept.big) {
          classes.push(makeToPlan(goalId, concept, inheritedPrereqs, scope, ancestry));
          return true;
        }
        const override = hoursOverride[concept.id];
        const hoursRaw = override !== undefined ? override : (concept.estHours ?? DEFAULT_CLASS_HOURS);
        const hours = Number.isFinite(hoursRaw) && hoursRaw > 0 ? hoursRaw : DEFAULT_CLASS_HOURS;
        const baseMinutes = Math.round(hours * PRACTICE_OVERHEAD * 60);
        const already = studiedByConcept.get(concept.id) ?? 0;
        const minutes = Math.max(baseMinutes - already, 1);
        const courseDay = courseDays[concept.id];
        const wc: WorkingClass = {
          kind: "class",
          ownerGoalId: goalId,
          conceptId: concept.id,
          title: concept.title,
          masteryCriteria: concept.masteryCriteria,
          scopeIds: scope,
          prereqs: inheritedPrereqs,
          ancestorGoalIds: ancestry,
          forceReady: concept.id === currentId,
          minutes,
          remaining: minutes,
          days: [],
          plannedEnd: null,
          chosen: chosenMap.get(concept.id) ?? null,
          courseDay: courseDay && courseDay >= today ? courseDay : null,
          originalChosen: chosenMap.get(concept.id) ?? null,
          matches: [],
        };
        classes.push(wc);
      }
      return false;
    };

    stopped = visit(root.id, [], [], [], new Set());
    void stopped;
    if (!classes.length) continue;
    units.push({ root, weeklyMinutes: root.weeklyHours * 60, classes, next: 0, usedByWeek: new Map() });
  }

  // What each class is needed for.
  for (const unit of units) {
    for (const c of unit.classes) {
      if (c.kind === "class") c.matches = constraints.filter((k) => matchesClass(c, k));
    }
  }

  const plannedEnd = new Map<string, number>();
  const pendingByGoal = new Map<string, number>();
  /** The latest end of the classes finished under each goal, so a chosen class laid out earlier still holds the sequence. */
  const goalEndMax = new Map<string, number>();
  for (const unit of units) {
    for (const c of unit.classes) {
      if (c.kind !== "class") continue;
      for (const gid of c.ancestorGoalIds) pendingByGoal.set(gid, (pendingByGoal.get(gid) ?? 0) + 1);
    }
  }

  // What is studied in a paused course has no date to wait for: it holds up no other course's plan (CAL14).
  const pausedCovers = new Set(goals.filter((g) => g.status === "paused").flatMap((g) => coveredByGoal.get(g.id) ?? []));
  const studiedInPaused = (conceptId: string): boolean => pausedCovers.has(conceptId) || goalOfConcept.get(conceptId)?.status === "paused";

  const prereqState = (conceptId: string): number | "done" | null => {
    const c = allConcepts.get(conceptId);
    if (c && atLeastProficient(c.status)) return "done";
    if (studiedInPaused(conceptId) || (c?.sameAs && studiedInPaused(c.sameAs.conceptId))) return "done";
    const end = plannedEnd.get(conceptId);
    if (end !== undefined) return end;
    if (c?.sameAs) {
      const target = allConcepts.get(c.sameAs.conceptId);
      if (target && atLeastProficient(target.status)) return "done";
      const targetEnd = plannedEnd.get(c.sameAs.conceptId);
      if (targetEnd !== undefined) return targetEnd;
    }
    return null;
  };
  const readyAt = (prereqs: readonly string[], atMs: number): boolean => {
    for (const p of prereqs) {
      const state = prereqState(p);
      if (state === "done") continue;
      if (state === null || state > atMs) return false;
    }
    return true;
  };
  const finishClass = (c: WorkingClass, endMs: number): void => {
    c.plannedEnd = endMs;
    plannedEnd.set(c.conceptId, endMs);
    for (const gid of c.ancestorGoalIds) {
      goalEndMax.set(gid, Math.max(goalEndMax.get(gid) ?? 0, endMs));
      const n = (pendingByGoal.get(gid) ?? 0) - 1;
      pendingByGoal.set(gid, Math.max(0, n));
      if (n > 0) continue;
      const familyEnd = goalEndMax.get(gid) ?? endMs;
      const g = goalsById.get(gid);
      if (g?.parentConceptId) plannedEnd.set(g.parentConceptId, familyEnd);
      for (const coveredId of coveredByGoal.get(gid) ?? []) plannedEnd.set(coveredId, familyEnd);
    }
  };

  const endOfDateMs = (date: string): number => clock.utcOf(addDays(date, 1), "00:00").getTime();

  /** Whether a unit would miss a given date at its weekly hours, and the nearest such date. */
  const riskFor = (unit: Unit, atMs: number): Risk | null => {
    const remaining = unit.classes.slice(unit.next);
    if (!remaining.length) return null;
    const currentDate = clock.dateOf(atMs);
    let risk: Risk | null = null;
    const seen = new Set<Constraint>();
    for (const c of remaining) {
      if (c.kind !== "class") continue;
      for (const k of c.matches) seen.add(k);
    }
    for (const k of seen) {
      if (k.date < currentDate) continue; // a passed date cannot be met by planning; it is still flagged
      let last = -1;
      for (let i = 0; i < remaining.length; i++) {
        const c = remaining[i]!;
        if (c.kind === "class" && c.matches.includes(k)) last = i;
      }
      if (last < 0) continue;
      let needed = 0;
      for (let i = 0; i <= last; i++) {
        const c = remaining[i]!;
        if (c.kind === "class") needed += c.remaining;
      }
      if (needed <= 0) continue;
      const endMs = endOfDateMs(k.date);
      const weeks = Math.max(0, (endMs - atMs) / (7 * DAY_MS));
      const available = weeks * unit.weeklyMinutes;
      if (needed > available + 1e-6) {
        if (!risk || k.date < risk.date) risk = { date: k.date, constraint: k };
      }
    }
    return risk;
  };

  const nearestDate = (unit: Unit, currentDate: string): string => {
    let best: string | null = null;
    for (let i = unit.next; i < unit.classes.length; i++) {
      const c = unit.classes[i]!;
      if (c.kind !== "class") continue;
      for (const k of c.matches) {
        if (k.date < currentDate) continue;
        if (!best || k.date < best) best = k.date;
      }
    }
    return best ?? "9999-12-31";
  };

  const activeUnits = () => units.filter((u) => u.next < u.classes.length);
  const advanceUnit = (unit: Unit): void => {
    while (unit.next < unit.classes.length) {
      const c = unit.classes[unit.next]!;
      if (c.kind === "class" && c.remaining <= 0) {
        unit.next++;
        continue;
      }
      break;
    }
  };

  // Classes with a chosen day (CAL3) or a course day (CAL6) are laid out first: the class takes its day's study
  // times, even before what it builds on is done (and is flagged locked), and what doesn't fit goes on into later
  // study times. A learner's chosen day wins over the course's day. In a strict goal a chosen day is still refused
  // through the main loop, but the course's day is a fact and stays, flagged.
  // Each study-time slot is a timeline: minutes already taken from its start, so a short class leaves the rest of
  // the slot usable (CAL9). Phase 2 spill-over never enters a slot another class has its own day on.
  const slotUsed = new Map<string, number>();
  const anchoredSlots = new Map<string, Set<Unit>>();
  const slotCapacity = (day: string, start: string, fallback: number): number => {
    const regular = slots.find((s) => s.weekday === weekdayOf(day) && s.start === start);
    return Math.max(fallback, regular?.minutes ?? 0);
  };
  const usualMinutes = minSlotMinutes || 45;
  const fixedCandidates: { unit: Unit; c: WorkingClass; index: number; source: "chosen" | "course"; date: string }[] = [];
  for (const unit of units) {
    for (let i = 0; i < unit.classes.length; i++) {
      const c = unit.classes[i]!;
      if (c.kind !== "class" || c.remaining <= 0 || c.days.length > 0) continue;
      if (c.chosen && unit.root.mode !== "strict") fixedCandidates.push({ unit, c, index: i, source: "chosen", date: c.chosen.date });
      else if (!c.chosen && c.courseDay) fixedCandidates.push({ unit, c, index: i, source: "course", date: c.courseDay });
    }
  }
  const fixedAnchor = (f: { c: WorkingClass; source: "chosen" | "course"; date: string }) =>
    f.source === "chosen" ? f.c.chosen! : { date: f.date, start: null, minutes: null };
  fixedCandidates.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (fixedAnchor(a).start ?? "00:00").localeCompare(fixedAnchor(b).start ?? "00:00") ||
      a.unit.root.createdAt.localeCompare(b.unit.root.createdAt) ||
      a.unit.root.id.localeCompare(b.unit.root.id) ||
      a.index - b.index,
  );
  const daySlotsFor = (c: WorkingClass, date: string): { start: string; minutes: number }[] => {
    const anchor = c.chosen ?? { date: c.courseDay ?? date, start: null, minutes: null };
    const regular = slots.filter((s) => s.weekday === weekdayOf(date)).sort((a, b) => a.start.localeCompare(b.start));
    if (anchor.start) {
      const matching = regular.find((s) => s.start === anchor.start);
      const anchorMinutes = anchor.minutes ?? matching?.minutes ?? Math.max(c.minutes, usualMinutes);
      const anchorEnd = minutesOf(anchor.start) + anchorMinutes;
      // The chosen time and length win on any day, even one with study times; later study times stay for spill-over
      // only when they start at or after the chosen block ends, so the class never overlaps itself.
      return [
        { start: anchor.start, minutes: anchorMinutes },
        ...regular.filter((s) => minutesOf(s.start) >= anchorEnd).map((s) => ({ start: s.start, minutes: s.minutes })),
      ];
    }
    const daySlots: { start: string; minutes: number }[] = regular.map((s) => ({ start: s.start, minutes: s.minutes }));
    if (!daySlots.length && c.chosen) {
      // (A chosen day with no study time always has a time; this only guards malformed input.)
      return [{ start: "09:00", minutes: anchor.minutes ?? Math.max(c.minutes, usualMinutes) }];
    }
    return daySlots;
  };
  const consume = (
    unit: Unit,
    c: WorkingClass,
    day: string,
    slot: { start: string; minutes: number },
    options: { exactStart?: boolean; onlyFree?: boolean } = {},
  ): boolean => {
    if (c.remaining <= 0) return false;
    const key = `${day}|${slot.start}`;
    if (options.onlyFree && anchoredSlots.has(key)) return false;
    const capacity = slotCapacity(day, slot.start, slot.minutes);
    const used = slotUsed.get(key) ?? 0;
    if (used >= capacity) return false;
    if (options.exactStart && used > 0) return false;
    const startMs = clock.utcOf(day, slot.start).getTime() + used * 60_000;
    if (startMs < nowMs) return false;
    const take = Math.min(c.remaining, slot.minutes, capacity - used);
    if (take <= 0) return false;
    slotUsed.set(key, used + take);
    const local = clock.dayParts(startMs);
    c.days.push({ date: local.date, start: local.start, minutes: take });
    c.remaining -= take;
    unit.usedByWeek.set(weekKey(local.date), (unit.usedByWeek.get(weekKey(local.date)) ?? 0) + take);
    if (c.remaining <= 0) finishClass(c, startMs + take * 60_000);
    return true;
  };
  // Phase 1: every class with its own day first takes that day's study times. A course day on a day with no study
  // time takes no time of day: it is shown that day for a usual study time's length and offered then (CAL6).
  const placedOnFixedDay = new Map<WorkingClass, boolean>();
  for (const candidate of fixedCandidates) {
    const { unit, c, source, date } = candidate;
    let placed = false;
    const hasStudyTime = slots.some((s) => s.weekday === weekdayOf(date));
    if (source === "course" && !hasStudyTime) {
      if (date >= today) {
        const take = Math.min(c.remaining, usualMinutes);
        if (take > 0) {
          c.days.push({ date, start: null, minutes: take });
          c.remaining -= take;
          unit.usedByWeek.set(weekKey(date), (unit.usedByWeek.get(weekKey(date)) ?? 0) + take);
          placed = true;
          if (c.remaining <= 0) finishClass(c, endOfDateMs(date));
        }
      }
    } else {
      for (const slot of daySlotsFor(c, date)) {
        const anchoredKey = `${date}|${slot.start}`;
        const owners = anchoredSlots.get(anchoredKey) ?? new Set<Unit>();
        owners.add(unit);
        anchoredSlots.set(anchoredKey, owners);
        if (consume(unit, c, date, slot, { exactStart: source === "chosen" && !!c.chosen?.start })) placed = true;
        if (c.remaining <= 0) break;
      }
    }
    placedOnFixedDay.set(c, placed);
    if (!placed) {
      if (source === "chosen") {
        // A day already past, or today with no study time left, is let go and said to have been missed.
        const hasFutureToday = date === today && daySlotsFor(c, date).some((slot) => clock.utcOf(date, slot.start).getTime() >= nowMs);
        if (date < today || (date === today && !hasFutureToday)) {
          c.chosen = null;
          c.chosenExpired = true;
          recordMissedChosen(c.conceptId, date);
        }
      } else {
        // A course day gone by (or with no study time left today) is let go, without being called missed; one whose
        // day could not take it goes on into later study times, its day kept as a chosen day's is.
        const hasFutureToday = date === today && daySlotsFor(c, date).some((slot) => clock.utcOf(date, slot.start).getTime() >= nowMs);
        if (date < today || (date === today && !hasFutureToday)) c.courseDay = null;
      }
    }
  }
  // Phase 2: what didn't fit goes on into the goal's next study times, never taking another class's own day slot.
  for (const candidate of fixedCandidates) {
    const { unit, c, source, date } = candidate;
    if (c.remaining <= 0) continue;
    if (source === "chosen" ? !c.chosen : !c.courseDay) continue;
    if (date < today) continue;
    for (let offset = 1; offset < MAX_PLAN_DAYS && c.remaining > 0; offset++) {
      const day = addDays(date, offset);
      const dayRegular = slots.filter((s) => s.weekday === weekdayOf(day)).sort((a, b) => a.start.localeCompare(b.start));
      for (const slot of dayRegular) {
        consume(unit, c, day, slot, { onlyFree: true });
        if (c.remaining <= 0) break;
      }
    }
  }
  // The roadmap goes on around a class with its own day: a class after it never jumps ahead of that day.
  for (const unit of units) {
    const earlierFixed: string[] = [];
    for (const c of unit.classes) {
      if (c.kind !== "class") continue;
      if ((c.originalChosen || c.courseDay) && c.days.length > 0 && c.remaining <= 0) {
        earlierFixed.push(c.conceptId);
        continue;
      }
      if (earlierFixed.length && c.remaining > 0) {
        for (const id of earlierFixed) if (!c.prereqs.includes(id) && id !== c.conceptId) c.prereqs.push(id);
      }
    }
  }
  for (const unit of units) advanceUnit(unit);

  if (slots.length || units.some((u) => u.classes.some((c) => c.kind === "class" && (c.chosen || c.courseDay)))) {
    for (let offset = 0; offset < MAX_PLAN_DAYS; offset++) {
      if (!activeUnits().some((u) => u.classes[u.next]?.kind === "class")) break;
      const date = addDays(today, offset);
      // Strict goals: a chosen time already passed today is missed (not refused); once its chosen day is gone, it is
      // let go as missed if its time had passed, else left for the final flag as refused.
      for (const unit of units) {
        if (unit.root.mode !== "strict") continue;
        for (const c of unit.classes) {
          if (c.kind !== "class" || !c.chosen || c.days.length > 0 || c.remaining <= 0) continue;
          const chosenDay = c.chosen;
          if (chosenDay.date > date) continue;
          if (chosenDay.date === date) {
            if (chosenDay.start && clock.utcOf(date, chosenDay.start).getTime() < nowMs) {
              c.chosen = null;
              c.chosenExpired = true;
              recordMissedChosen(c.conceptId, date);
            }
            continue;
          }
          const hadUsable = chosenDay.start
            ? clock.utcOf(chosenDay.date, chosenDay.start).getTime() >= nowMs
            : daySlotsFor(c, chosenDay.date).some((s) => clock.utcOf(chosenDay.date, s.start).getTime() >= nowMs);
          if (!hadUsable) {
            c.chosenExpired = true;
            recordMissedChosen(c.conceptId, chosenDay.date);
          }
          c.chosen = null;
        }
      }
      const daySlots: { start: string; minutes: number }[] = slots.filter((s) => s.weekday === weekdayOf(date)).map((s) => ({ start: s.start, minutes: s.minutes }));
      // A chosen day with no study time (or at a time not in the weekly study times) gets the time the learner chose,
      // for any class whose chosen day this is (not only the unit's next class), keeping the chosen length when given.
      for (const unit of units) {
        for (const c of unit.classes) {
          if (c.kind !== "class" || c.remaining <= 0 || !c.chosen || c.chosen.date !== date || c.days.length > 0) continue;
          const start = c.chosen.start ?? (daySlots.length ? null : "09:00");
          if (!start) continue;
          const existing = daySlots.find((s) => s.start === start);
          if (existing) {
            if (c.chosen.minutes != null) existing.minutes = c.chosen.minutes;
            continue;
          }
          daySlots.push({ start, minutes: c.chosen.minutes ?? Math.max(c.minutes, usualMinutes) });
        }
      }
      daySlots.sort((a, b) => a.start.localeCompare(b.start));
      if (!daySlots.length) continue;
      const byGoal = (a: { unit: Unit }, b: { unit: Unit }) => a.unit.root.createdAt.localeCompare(b.unit.root.createdAt) || a.unit.root.id.localeCompare(b.unit.root.id);
      for (const slot of daySlots) {
        const key = `${date}|${slot.start}`;
        const anchoredOwners = anchoredSlots.get(key);
        const capacity = slotCapacity(date, slot.start, slot.minutes);
        const usedAtStart = slotUsed.get(key) ?? 0;
        if (usedAtStart >= capacity) continue;
        let cursorMs = clock.utcOf(date, slot.start).getTime() + usedAtStart * 60_000;
        if (cursorMs < nowMs) continue;
        const week = weekKey(date);
        let remainingSlot = capacity - usedAtStart;
        const attempted = new Set<Unit>();
        // Pack the slot sequentially: a short class leaves its remaining minutes for the next eligible class/goal,
        // with the same chosen, risk, weekly-hours and readiness rules.
        while (remainingSlot > 0) {
          const slotDate = clock.dateOf(cursorMs);
          const eligible: { unit: Unit; risk: Risk | null; chosen: boolean; behind: number; nearest: string }[] = [];
          for (const unit of activeUnits()) {
            if (attempted.has(unit) || anchoredOwners?.has(unit)) continue;
            const c = unit.classes[unit.next]!;
            if (c.kind !== "class") continue;
            let isChosenSlot = false;
            const chosenDay = c.chosen;
            if (chosenDay && chosenDay.date >= today && c.days.length === 0) {
              if (unit.root.mode === "strict") {
                if (date < chosenDay.date) continue;
                if (date === chosenDay.date) {
                  if (slotDate !== date) continue;
                  // Match only the slot the chosen start belongs to: an advanced cursor inside an earlier regular
                  // slot must not satisfy a later chosen start (or the class gets placed once there and again in its own slot).
                  if (chosenDay.start && chosenDay.start !== slot.start) continue;
                  if (chosenDay.start && cursorMs !== clock.utcOf(date, slot.start).getTime()) continue;
                  isChosenSlot = true;
                } else {
                  c.chosen = null;
                }
              } else {
                c.chosen = null;
              }
            }
            if (!c.forceReady && !readyAt(c.prereqs, cursorMs)) {
              if (!(isChosenSlot && unit.root.mode === "relaxed")) continue;
            }
            const risk = isChosenSlot ? null : riskFor(unit, cursorMs);
            const used = unit.usedByWeek.get(week) ?? 0;
            if (!isChosenSlot && !risk && used >= unit.weeklyMinutes) continue;
            eligible.push({ unit, risk, chosen: isChosenSlot, behind: unit.weeklyMinutes - used, nearest: nearestDate(unit, date) });
          }
          if (!eligible.length) break;
          const chosen = eligible.filter((e) => e.chosen).sort(byGoal);
          const atRisk = eligible
            .filter((e) => !e.chosen && e.risk)
            .sort((a, b) => a.risk!.date.localeCompare(b.risk!.date) || byGoal(a, b));
          const others = eligible
            .filter((e) => !e.chosen && !e.risk)
            .sort((a, b) => b.behind - a.behind || a.nearest.localeCompare(b.nearest) || byGoal(a, b));
          const pick = chosen[0] ?? atRisk[0] ?? others[0];
          if (!pick) break;
          const unit = pick.unit;
          attempted.add(unit);
          const first = unit.classes[unit.next]!;
          const usedAtPick = unit.usedByWeek.get(week) ?? 0;
          let consumed = 0;
          while (remainingSlot > 0 && unit.next < unit.classes.length) {
            const c = unit.classes[unit.next]!;
            if (c.kind !== "class") break;
            const localDate = clock.dateOf(cursorMs);
            const localStart = clock.dayParts(cursorMs).start;
            const chosenHere = !!(c.chosen && c.chosen.date >= today && c.days.length === 0);
            if (c !== first && chosenHere) {
              if (c.chosen!.date !== localDate) break;
              // Same rule as eligibility: a chosen start matches only its own slot, never a later cursor position
              // inside an earlier regular slot.
              if (c.chosen!.start && c.chosen!.start !== slot.start) break;
              if (c.chosen!.start && cursorMs !== clock.utcOf(date, slot.start).getTime()) break;
            }
            if (!c.forceReady && !readyAt(c.prereqs, cursorMs)) break;
            const weeklyLeft =
              pick.chosen || pick.risk || (chosenHere && c.chosen!.date === localDate)
                ? Infinity
                : Math.max(0, unit.weeklyMinutes - usedAtPick - consumed);
            let take = Math.min(remainingSlot, c.remaining, weeklyLeft);
            if (chosenHere && c.chosen!.date === localDate && c.chosen!.minutes != null) take = Math.min(take, c.chosen!.minutes);
            if (take <= 0) break;
            // A chosen class already partly placed at this date/start must not be given a second entry there.
            if (
              c.chosen &&
              c.chosen.date === localDate &&
              c.chosen.start === localStart &&
              c.days.some((d) => d.date === localDate && d.start === localStart)
            ) {
              break;
            }
            c.days.push({ date: localDate, start: localStart, minutes: take });
            cursorMs += take * 60_000;
            remainingSlot -= take;
            consumed += take;
            c.remaining -= take;
            if (c.remaining <= 0) {
              finishClass(c, cursorMs);
              advanceUnit(unit);
            } else {
              break;
            }
          }
          if (consumed > 0) unit.usedByWeek.set(week, usedAtPick + consumed);
        }
        if (remainingSlot < capacity - usedAtStart) slotUsed.set(key, capacity - remainingSlot);
      }
    }
  }

  // Big topics waiting to be planned (CAL1 rule 5): after what they build on, with no study times.
  for (const unit of units) {
    while (unit.next < unit.classes.length && unit.classes[unit.next]!.kind === "to_plan") {
      const c = unit.classes[unit.next]!;
      let latest = 0;
      let resolved = true;
      for (const p of c.prereqs) {
        const state = prereqState(p);
        if (state === "done") continue;
        if (state === null) {
          resolved = false;
          break;
        }
        latest = Math.max(latest, state);
      }
      if (!resolved) break;
      c.placeholderDate = clock.dateOf(Math.max(nowMs, latest));
      unit.next++;
    }
  }

  // Turn the engine's working classes into output classes, with their flags.
  const classes: CalendarClass[] = [];
  for (const r of studiedRows) {
    const g = goalsById.get(r.goal_id);
    if (!g) continue;
    const bp = parseBlueprint(r.blueprint);
    const conceptId = bp?.focus?.conceptId ?? null;
    const c = conceptId ? allConcepts.get(conceptId) : null;
    // A concept already proficient or mastered isn't shown as a studied class on the calendar (CAL10), but planCalendar
    // keeps the row for Home's Today banner (its time still counts above).
    const hideOnCalendar = !!c && atLeastProficient(c.status);
    const local = clock.dayParts(new Date(r.started_at).getTime());
    const minutes = sessionMinutes(r.started_at, r.ended_at, bp);
    classes.push({
      kind: "class",
      id: `studied:${r.id}`,
      conceptId,
      title: c?.title ?? bp?.focus?.title ?? "Lesson",
      masteryCriteria: c?.masteryCriteria ?? null,
      goalId: g.id,
      goalSlug: g.slug,
      goalStatement: g.statement,
      status: "studied",
      minutes,
      days: [{ date: local.date, start: local.start, minutes }],
      late: [],
      sessionId: r.id,
      ...(hideOnCalendar ? { hideOnCalendar: true } : {}),
    });
  }

  const issues: CalendarIssue[] = [];
  const hhmm = (minutesOfDay: number): string => `${String(Math.floor(minutesOfDay / 60)).padStart(2, "0")}:${String(minutesOfDay % 60).padStart(2, "0")}`;
  let simulationsLeft = 40;
  /** Run the engine again with a change, without working out fixes for it (so a fix is known to work). */
  const simulate = (extra: CalendarChanges): CalendarPlan | null => {
    if (simulationsLeft <= 0) return null;
    simulationsLeft--;
    const baseChanges = options.changes;
    const chosen = { ...(baseChanges?.chosen ?? {}) } as Record<string, ChosenDay | null>;
    for (const [id, day] of Object.entries(extra.chosen ?? {})) chosen[id] = day;
    const changes: CalendarChanges = {
      ...(extra.slots !== undefined ? { slots: extra.slots } : baseChanges?.slots !== undefined ? { slots: baseChanges.slots } : {}),
      hours: { ...hoursOverride, ...(extra.hours ?? {}) },
      ...(Object.keys(chosen).length ? { chosen } : {}),
      ...(baseChanges?.courses ? { courses: baseChanges.courses } : {}),
    };
    return planCalendarWith(store, { ...options, changes }, false);
  };
  const stillMisses = (plan: CalendarPlan | null, c: WorkingClass, k: Constraint): boolean => {
    if (!plan) return true;
    const out = plan.classes.find((x) => x.status === "planned" && x.conceptId === c.conceptId);
    if (!out || !out.days.length) return true;
    return out.days.at(-1)!.date > k.date;
  };
  const extraSlotBefore = (k: Constraint, minutes: number): Slot | null => {
    if (k.date < today) return null;
    const lastOffset = Math.min(7, daysBetween(k.date, today));
    for (let off = 0; off <= lastOffset; off++) {
      const day = addDays(today, off);
      if (day > k.date) break;
      const weekday = weekdayOf(day);
      const daySlots = slots.filter((s) => s.weekday === weekday);
      for (let t = 8 * 60; t + minutes <= 22 * 60; t += 30) {
        const startMs = clock.utcOf(day, hhmm(t)).getTime();
        if (startMs < nowMs || startMs > endOfDateMs(k.date)) continue;
        if (daySlots.some((s) => {
          const [sh, sm] = s.start.split(":").map(Number) as [number, number];
          const sMin = sh * 60 + sm;
          return t < sMin + s.minutes && t + minutes > sMin;
        })) continue;
        return { weekday, start: hhmm(t), minutes };
      }
    }
    return null;
  };
  const waysForLate = (c: WorkingClass, k: Constraint): FixWay[] => {
    if (!withFixes) return [];
    const ways: FixWay[] = [];
    // More study time: add one weekly study time, and see whether the engine then meets the date.
    if (k.date >= today) {
      for (const minutes of [30, 45, 60, 90, 120, 180, 240, 360, 480, 720]) {
        const extra = extraSlotBefore(k, minutes);
        if (!extra) continue;
        if (!stillMisses(simulate({ slots: [...slots, extra] }), c, k)) {
          ways.push({
            kind: "more_study_time",
            description: `Add a study time of about ${minutes} minutes a week before ${k.date}.`,
            minutesPerWeek: minutes,
          });
          break;
        }
      }
    }
    // Moving the class to the day it is needed: the engine lays it out there first.
    if (k.date >= today) {
      let start = "09:00";
      if (k.date === today) {
        const localNow = clock.dayParts(nowMs);
        const [h, m] = localNow.start.split(":").map(Number) as [number, number];
        const next = Math.ceil((h * 60 + m + 30) / 30) * 30;
        start = next < 23 * 60 + 30 ? hhmm(next) : "";
      }
      if (start) {
        const move: ChosenDay = { date: k.date, start, minutes: Math.min(720, Math.max(30, c.minutes)) };
        const sim = simulate({ chosen: { [c.conceptId]: move } });
        const out = sim?.classes.find((x) => x.status === "planned" && x.conceptId === c.conceptId);
        if (out && out.days.length && out.days[0]!.date === k.date && out.days.at(-1)!.date <= k.date && !out.locked) {
          ways.push({ kind: "move_class", conceptId: c.conceptId, goalId: c.ownerGoalId, description: `Move this class to ${k.date}, before it is needed.` });
        }
      }
    }
    // Less in the lesson: find an amount of hours at which the lesson still finishes by the date.
    const concept = allConcepts.get(c.conceptId);
    const baseHours = hoursOverride[c.conceptId] !== undefined ? hoursOverride[c.conceptId]! : (concept?.estHours ?? DEFAULT_CLASS_HOURS);
    if (baseHours > 0.05) {
      const low = 0.01;
      if (!stillMisses(simulate({ hours: { [c.conceptId]: low } }), c, k)) {
        let lo = low;
        let hi = baseHours;
        for (let i = 0; i < 5; i++) {
          const mid = (lo + hi) / 2;
          if (!stillMisses(simulate({ hours: { [c.conceptId]: mid } }), c, k)) lo = mid;
          else hi = mid;
        }
        const target = Math.max(low, Math.floor(lo * 100) / 100);
        if (!stillMisses(simulate({ hours: { [c.conceptId]: target } }), c, k)) {
          ways.push({
            kind: "less_in_lesson",
            conceptId: c.conceptId,
            goalId: c.ownerGoalId,
            description: `Set this lesson to about ${Math.round(target * 10) / 10} hours instead of ${Math.round(baseHours * 10) / 10}, so it finishes before ${k.date}.`,
          });
        }
      }
    }
    return ways;
  };

  for (const unit of units) {
    for (const c of unit.classes) {
      const owner = goalsById.get(c.ownerGoalId)!;
      if (c.kind === "to_plan") {
        classes.push({
          kind: "class",
          id: `to_plan:${c.conceptId}`,
          conceptId: c.conceptId,
          title: c.title,
          masteryCriteria: c.masteryCriteria,
          goalId: owner.id,
          goalSlug: owner.slug,
          goalStatement: owner.statement,
          status: "to_plan",
          minutes: null,
          days: c.placeholderDate ? [{ date: c.placeholderDate, start: null, minutes: 0 }] : [],
          late: [],
        });
        continue;
      }
      const late: ClassMiss[] = [];
      const lastDate = c.days.at(-1)?.date ?? null;
      if (lastDate) {
        for (const k of c.matches) {
          if (lastDate <= k.date) continue;
          const miss: ClassMiss = {
            kind: k.kind,
            id: k.id,
            ...(k.assignmentId !== undefined ? { assignmentId: k.assignmentId } : {}),
            title: k.title,
            date: k.date,
            daysLate: daysBetween(lastDate, k.date),
          };
          late.push(miss);
          issues.push({
            kind: "late_class",
            conceptId: c.conceptId,
            classId: `class:${c.conceptId}`,
            title: c.title,
            goalId: owner.id,
            goalSlug: owner.slug,
            goalStatement: owner.statement,
            date: lastDate,
            neededFor: { kind: k.kind, id: k.id, ...(k.assignmentId !== undefined ? { assignmentId: k.assignmentId } : {}), title: k.title, date: k.date },
            daysLate: miss.daysLate,
            ways: waysForLate(c, k),
          });
        }
      }
      let locked: boolean | undefined;
      const chosenDay = c.originalChosen && c.originalChosen.date >= today && !c.chosenExpired ? c.originalChosen : null;
      const courseDay = !c.chosen && c.courseDay && c.courseDay >= today ? c.courseDay : null;
      const fixedDate = chosenDay?.date ?? courseDay;
      if (fixedDate) {
        if (c.days.length) {
          const first = c.days[0]!;
          // A day with no time of day starts at the beginning of its day, so what builds on it is still ahead.
          const firstStart = first.start ? clock.utcOf(first.date, first.start).getTime() : clock.utcOf(first.date, "00:00").getTime();
          if (fixedDate === first.date) {
            for (const p of c.prereqs) {
              const state = prereqState(p);
              if (state === "done") continue;
              if (state === null || state > firstStart) {
                locked = true;
                break;
              }
            }
          } else if (chosenDay && unit.root.mode === "strict") {
            issues.push({
              kind: "chosen_refused",
              conceptId: c.conceptId,
              classId: `class:${c.conceptId}`,
              title: c.title,
              goalId: owner.id,
              goalSlug: owner.slug,
              goalStatement: owner.statement,
              date: chosenDay.date,
              ways: [{ kind: "move_class", conceptId: c.conceptId, goalId: c.ownerGoalId, description: "Choose a day after what this class builds on is planned to end." }],
            });
          }
        } else if (chosenDay && unit.root.mode === "strict") {
          issues.push({
            kind: "chosen_refused",
            conceptId: c.conceptId,
            classId: `class:${c.conceptId}`,
            title: c.title,
            goalId: owner.id,
            goalSlug: owner.slug,
            goalStatement: owner.statement,
            date: chosenDay.date,
            ways: [{ kind: "move_class", conceptId: c.conceptId, goalId: c.ownerGoalId, description: "Choose a day after what this class builds on is planned to end." }],
          });
        }
      }
      classes.push({
        kind: "class",
        id: `class:${c.conceptId}`,
        conceptId: c.conceptId,
        title: c.title,
        masteryCriteria: c.masteryCriteria,
        goalId: owner.id,
        goalSlug: owner.slug,
        goalStatement: owner.statement,
        status: "planned",
        minutes: c.minutes,
        hours: allConcepts.get(c.conceptId) ? (hoursOverride[c.conceptId] ?? allConcepts.get(c.conceptId)!.estHours ?? null) : null,
        days: c.days.map((d) => ({ date: d.date, start: d.start, minutes: d.minutes })),
        late,
        neededFor: c.matches
          .map((k) => ({ kind: k.kind, id: k.id, ...(k.assignmentId !== undefined ? { assignmentId: k.assignmentId } : {}), title: k.title, date: k.date }))
          .sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title)),
        ...(locked ? { locked: true } : {}),
        ...(c.chosen ? { chosen: c.chosen } : {}),
        ...(c.courseDay ? { courseDay: c.courseDay } : {}),
      });
    }
  }

  for (const m of missedChosen) {
    issues.push({
      kind: "chosen_missed",
      conceptId: m.conceptId,
      title: m.title,
      goalId: m.goal.id,
      goalSlug: m.goal.slug,
      goalStatement: m.goal.statement,
      date: m.date,
      ways: [],
    });
  }

  const pendingUnits = units.filter((u) => u.classes.slice(u.next).some((c) => c.kind === "class" && c.remaining > 0));
  const pendingGoals = pendingUnits.map((u) => ({ id: u.root.id, slug: u.root.slug, statement: u.root.statement }));
  if (pendingGoals.length) {
    if (!slots.length) {
      issues.push({ kind: "no_study_times", goals: pendingGoals, ways: [{ kind: "more_study_time", description: "Set your study times in your profile." }] });
    } else {
      issues.push({ kind: "beyond_horizon", goals: pendingGoals, ways: [{ kind: "more_study_time", description: "Set more study times, or lower a goal's hours per week." }] });
    }
  }

  const weeklyUnits = units.filter((u) => u.classes.some((c) => c.kind === "class"));
  const weeklyRequired = weeklyUnits.reduce((sum, u) => sum + u.weeklyMinutes, 0);
  const weeklyAvailable = slots.reduce((sum, s) => sum + s.minutes, 0);
  if (weeklyUnits.length && weeklyAvailable > 0 && weeklyRequired > weeklyAvailable + 1e-6) {
    const gap = Math.ceil(weeklyRequired - weeklyAvailable);
    issues.push({
      kind: "overcommitted",
      requiredWeeklyMinutes: Math.round(weeklyRequired),
      availableWeeklyMinutes: weeklyAvailable,
      ways: [{ kind: "more_study_time", description: `Add about ${gap} minutes of study times a week, or lower a goal's hours per week.`, minutesPerWeek: gap }],
    });
  }

  classes.sort((a, b) => {
    const da = a.days[0]?.date ?? "9999-12-31";
    const db = b.days[0]?.date ?? "9999-12-31";
    return da.localeCompare(db) || (a.days[0]?.start ?? "").localeCompare(b.days[0]?.start ?? "") || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
  calendarEvents.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return { generatedAt: now.toISOString(), timezone: tz, classes, events: calendarEvents, issues };
}

/** Show every class of a known input (with the fixes for what doesn't fit); `calendarInRange` cuts what a page asks for. */
export function planCalendar(store: Store, options: CalendarOptions = {}, withFixes = true): CalendarPlan {
  return planCalendarWith(store, options, withFixes);
}

/** What a change would do before it is kept: the changed plan and the classes it moves. Nothing is stored. */
export function previewCalendar(store: Store, options: CalendarOptions = {}, changes: CalendarChanges = {}): CalendarPreview {
  const base = planCalendarWith(store, { ...options, changes: options.changes }, false);
  const plan = planCalendarWith(store, { ...options, changes }, false);
  const baseClasses = new Map(base.classes.filter((c) => c.status === "planned" && c.conceptId).map((c) => [c.conceptId!, c]));
  const moved: CalendarPreview["moved"] = [];
  for (const c of plan.classes) {
    if (c.status !== "planned" || !c.conceptId) continue;
    const before = baseClasses.get(c.conceptId);
    if (!before) continue;
    const same =
      before.minutes === c.minutes &&
      before.days.length === c.days.length &&
      before.days.every((d, i) => d.date === c.days[i]!.date && d.start === c.days[i]!.start && d.minutes === c.days[i]!.minutes);
    if (!same) {
      moved.push({
        conceptId: c.conceptId,
        title: c.title,
        goalId: c.goalId,
        goalSlug: c.goalSlug,
        goalStatement: c.goalStatement,
        from: before.days,
        to: c.days,
        fromMinutes: before.minutes,
        toMinutes: c.minutes,
      });
    }
  }
  moved.sort((a, b) => a.conceptId.localeCompare(b.conceptId));
  const breaks: MoveBreak[] = [];
  const requested = Object.entries(changes.chosen ?? {})
    .filter(([, day]) => day !== null)
    .map(([conceptId]) => conceptId);
  for (const conceptId of requested) {
    const cls = plan.classes.find((c) => c.status === "planned" && c.conceptId === conceptId);
    if (!cls) continue;
    const base = { conceptId, title: cls.title, goalId: cls.goalId, goalSlug: cls.goalSlug, goalStatement: cls.goalStatement };
    const refused = plan.issues.find((i) => i.kind === "chosen_refused" && i.conceptId === conceptId);
    if (refused) {
      breaks.push({
        ...base,
        kind: "refused",
        ...(refused.date ? { date: refused.date } : {}),
        message: "In a strict goal, that day is before what this lesson builds on ends, so it is refused.",
      });
    }
    if (cls.locked) {
      breaks.push({
        ...base,
        kind: "before_prerequisite",
        message: "Placed before what it builds on ends: the lesson may still be locked on that day.",
      });
    }
    for (const miss of cls.late) {
      breaks.push({
        ...base,
        kind: "late",
        date: miss.date,
        daysLate: miss.daysLate,
        neededFor: miss,
        message: `After ${miss.title} (${miss.date}) by ${miss.daysLate} day${miss.daysLate === 1 ? "" : "s"}.`,
      });
    }
  }
  breaks.sort((a, b) => a.conceptId.localeCompare(b.conceptId) || a.kind.localeCompare(b.kind) || (a.date ?? "").localeCompare(b.date ?? ""));
  return { plan, moved, breaks };
}

/** Whether a class has any day inside a local date range (inclusive). */
export function classInRange(c: CalendarClass, from: string, to: string): boolean {
  return c.days.some((d) => d.date >= from && d.date <= to);
}

/** Cut a plan to a range of local days for the calendar page (classes keep only the days inside it). */
export function calendarInRange(plan: CalendarPlan, from: string, to: string, options: { includeStudiedProficient?: boolean } = {}): CalendarPlan {
  const classes = plan.classes
    .filter((c) => options.includeStudiedProficient || !c.hideOnCalendar)
    .map((c) => {
      const copy: CalendarClass = { ...c, days: c.days.filter((d) => d.date >= from && d.date <= to) };
      delete copy.hideOnCalendar;
      return copy;
    })
    .filter((c) => c.days.length > 0);
  const events = plan.events.filter((e) => e.date >= from && e.date <= to);
  const shown = new Set(classes.map((c) => c.id));
  const issues = plan.issues.filter((i) => !i.classId || shown.has(i.classId));
  return { ...plan, classes, events, issues };
}
