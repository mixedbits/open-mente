import { StateError, type Goal, type Store } from "../state/store.ts";
import { courseDaysForLearner } from "./course-days.ts";
import { planCalendar, type CalendarChanges, type CalendarOptions } from "./engine.ts";

/** One course's share of the learner's study time (CAL14), and when it is done at that pace. */
export interface CourseLoad {
  goalId: string;
  slug: string;
  statement: string;
  /** Hours a week when it isn't paused. */
  weeklyHours: number;
  paused: boolean;
  /** The last day the engine plans a class of it; null when paused, with no study times, or when some of it isn't reached. */
  finish: string | null;
  /** A big topic of it still has no roadmap, so more comes after `finish`. */
  more: boolean;
  /** Its classes planned after a date they are needed for. */
  late: number;
}

/**
 * Every course that study time is shared by (CAL14): the learner's goals with classes ahead, and the paused ones. With
 * `changes` (other study times, other hours a week), what it would be; nothing is kept.
 */
export function courseLoads(store: Store, learnerId: string, options: Omit<CalendarOptions, "changes" | "learnerId"> = {}, changes: Pick<CalendarChanges, "slots" | "courses"> = {}): CourseLoad[] {
  const goals = store.goalsOf(learnerId);
  const byId = new Map(goals.map((g) => [g.id, g]));
  const rootOf = (id: string): Goal | undefined => {
    let at = byId.get(id);
    while (at?.parentGoalId && byId.has(at.parentGoalId)) at = byId.get(at.parentGoalId);
    return at;
  };
  // (With the days of paused courses too: one may be tried as resumed.)
  const plan = planCalendar(store, { ...options, learnerId, changes, courseDays: courseDaysForLearner(store, learnerId) }, false);
  const unreached = new Set(plan.issues.filter((i) => i.kind === "beyond_horizon" || i.kind === "no_study_times").flatMap((i) => (i.goals ?? []).map((g) => g.id)));
  const loads = new Map<string, CourseLoad>();
  const loadOf = (g: Goal): CourseLoad => {
    const hours = changes.courses?.[g.id];
    const load = loads.get(g.id) ?? {
      goalId: g.id,
      slug: g.slug,
      statement: g.statement,
      weeklyHours: hours || g.weeklyHours,
      paused: hours === undefined ? g.status === "paused" : hours === 0,
      finish: null,
      more: false,
      late: 0,
    };
    loads.set(g.id, load);
    return load;
  };
  for (const g of goals) {
    if (isCourse(g) && (g.status === "paused" || changes.courses?.[g.id] === 0) && store.concepts(g.id).length) loadOf(g);
  }
  for (const c of plan.classes) {
    if (c.status === "studied") continue;
    const root = rootOf(c.goalId);
    if (!root) continue;
    const load = loadOf(root);
    if (c.status === "to_plan") {
      load.more = true;
      continue;
    }
    if (c.late.length) load.late++;
    const last = c.days.at(-1)?.date ?? null;
    if (last && !unreached.has(root.id) && (!load.finish || last > load.finish)) load.finish = last;
  }
  return goals.flatMap((g) => loads.get(g.id) ?? []);
}

const isCourse = (g: Goal): boolean => !g.parentGoalId && !g.space && g.kind !== "maintenance" && (g.status === "active" || g.status === "paused");

/** The hours asked for by course, once each is one of the learner's courses. */
export function checkCourses(store: Store, learnerId: string, courses: readonly { goalId: string; hours: number }[]): Record<string, number> {
  const mine = new Set(store.goalsOf(learnerId).filter(isCourse).map((g) => g.id));
  for (const c of courses) if (!mine.has(c.goalId)) throw new StateError("not_found", "Course not found.");
  return Object.fromEntries(courses.map((c) => [c.goalId, c.hours]));
}
