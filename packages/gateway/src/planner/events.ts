import type { StoreContext } from "../state/store/context.ts";
import { timeFit, type EventFit, type TimeFit } from "./timefit.ts";

/**
 * A course's due dates and exams (SC3, DESIGN §8.1: a course is planned backward from its real dates). Each date still
 * ahead is checked on its own: what has to be studied by then is every lesson up to the last it covers that isn't
 * proficient yet.
 */

/** `lessons`: the required lessons in the roadmap's order, by title; `done`: the ids of those already proficient. */
export function datedEvents(ctx: StoreContext, goalId: string, fit: TimeFit, lessons: readonly { title: string; hours: number }[], done: ReadonlySet<string>, weeklyHours: number): EventFit[] {
  const rows = ctx.db.all<{ kind: "exam" | "due"; title: string; at: string; scope: string }>("SELECT kind, title, at, scope_concept_ids AS scope FROM external_events WHERE goal_id = ? ORDER BY at, id", goalId);
  if (!rows.length) return [];
  const today = ctx.now();
  const day = today.toISOString().slice(0, 10);
  const byTitle = new Map(ctx.db.all<{ id: string; title: string }>("SELECT id, title FROM concepts WHERE goal_id = ?", goalId).map((c) => [c.title, c.id]));
  return rows.flatMap((r) => {
    if (r.at < day) return [];
    const scope = new Set(JSON.parse(r.scope) as string[]);
    const last = lessons.reduce((at, l, i) => (scope.has(byTitle.get(l.title) ?? "") ? i : at), -1);
    // What it covered was removed from the goal: nothing to say of it. (One only optional, or studied elsewhere, stays.)
    if (![...byTitle.values()].some((id) => scope.has(id))) return [];
    const hours = lessons.slice(0, last + 1).reduce((n, l) => n + (done.has(byTitle.get(l.title) ?? "") ? 0 : l.hours), 0);
    const by = timeFit({ studyHours: hours, weeklyHours, deadline: r.at, profileWeeklyHours: fit.profileWeeklyHours, today });
    return [{ kind: r.kind, title: r.title, at: r.at, fit: by.fit, requiredWeeklyHours: by.requiredWeeklyHours }];
  });
}
