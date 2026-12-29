import { addAssignment } from "../homework/assignments.ts";
import type { StoredPlan } from "../planner/planner.ts";
import type { Store } from "../state/store.ts";

/**
 * The rows of a course's CSV that aren't lessons, and its dated rows (SC3, CAL6), once the roadmap made from it is
 * approved: a homework row becomes an assignment on the lesson before it, an exam row's checkpoint covers every
 * lesson since the last one, and homework and exam dates are kept for the schedule to plan back from. A lesson row's
 * date is the day its class meets, kept in `plan.course.due` for the calendar, not a due date (CAL6).
 */
export function applyCourseRows(store: Store, goalId: string, plan: StoredPlan): void {
  const course = plan.madeFrom === "csv" ? plan.course : undefined;
  const byTitle = new Map(store.concepts(goalId).map((c) => [c.title, c.id]));
  const title = new Map(plan.draft.concepts.map((c) => [c.key, c.title]));
  const id = (key: string) => byTitle.get(title.get(key) ?? "") ?? null;
  const ids = (keys: readonly string[]) => keys.flatMap((k) => id(k) ?? []);
  store.db.tx(() => {
    // Approved again after a rebuild: what came from the rows is made again, but an assignment worked on stays.
    store.db.run("DELETE FROM external_events WHERE goal_id = ?", goalId);
    store.db.run(
      `DELETE FROM assignments WHERE goal_id = ? AND from_course = 1
         AND NOT EXISTS (SELECT 1 FROM assignment_questions q WHERE q.assignment_id = assignments.id AND TRIM(q.working) != '')
         AND NOT EXISTS (SELECT 1 FROM assignment_messages m WHERE m.assignment_id = assignments.id)
         AND NOT EXISTS (SELECT 1 FROM assignment_files f WHERE f.assignment_id = assignments.id)`,
      goalId,
    );
    if (!course) return;
    // Those kept from before, each matched to one row at most (rows may share a name).
    const before = store.db.all<{ id: number; title: string }>("SELECT id, title FROM assignments WHERE goal_id = ? AND from_course = 1 ORDER BY id", goalId);
    const event = (kind: "exam" | "due", name: string, at: string, scope: string[], assignmentId: number | null = null) =>
      store.db.run(
        "INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids, assignment_id) VALUES (?, ?, ?, ?, ?, ?)",
        goalId,
        kind,
        name,
        at,
        JSON.stringify(scope),
        assignmentId,
      );
    for (const h of course.homework) {
      const conceptId = id(h.lesson);
      const match = before.findIndex((a) => a.title === h.title);
      const kept = match < 0 ? undefined : before.splice(match, 1)[0];
      // (One kept from before the rebuild goes to its lesson as it is now.)
      if (kept) store.db.run("UPDATE assignments SET concept_id = ?, due = ? WHERE id = ?", conceptId, h.due, kept.id);
      const assignmentId = kept
        ? kept.id
        : (() => {
            const made = addAssignment(store, goalId, { title: h.title, due: h.due, conceptId, material: h.material });
            store.db.run("UPDATE assignments SET from_course = 1 WHERE id = ?", made.id);
            return made.id;
          })();
      // Linked to its assignment, so the calendar shows it once with the due date the learner can edit.
      if (h.due) event("due", h.title, h.due, conceptId ? [conceptId] : [], assignmentId);
    }
    // Each exam closes a milestone: the one that holds its last lesson. Its checkpoint covers all since the exam before.
    const milestones = store.milestones(goalId);
    for (const e of course.exams) {
      const scope = ids(e.covers);
      if (e.due) event("exam", e.title, e.due, scope);
      const last = id(e.last);
      const closing = milestones.find((m) => last && m.conceptIds.includes(last));
      if (closing && scope.some((c) => !closing.conceptIds.includes(c))) store.db.run("UPDATE milestones SET covers = ? WHERE id = ?", JSON.stringify(scope), closing.id);
    }
  });
}
