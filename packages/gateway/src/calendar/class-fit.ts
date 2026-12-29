import { z } from "zod";
import { PACKS } from "../planner/draft.ts";
import type { LlmDeps } from "../session/llm.ts";
import { jsonCall } from "../session/llm.ts";
import { setLessonLength, type LessonLength } from "../session/lesson-length.ts";
import { atLeastProficient } from "../state/mastery.ts";
import { changeRoadmap, RoadmapChangeError, type RoadmapChange } from "../state/roadmap-change.ts";
import { StateError, type Store } from "../state/store.ts";

/** A proposal to fit a lesson's goals to the time it has (CAL4). Shown first; nothing changes until agreed. */
export interface FitProposal {
  masteryCriteria: string;
  estHours: number;
  /** What is left out of the lesson's goals, in words (empty: nothing). */
  leftOut: string;
  /** What is left out, as a class of its own after this one, when it is a whole part of the topic. */
  secondClass: { title: string; masteryCriteria: string; estHours: number } | null;
}

const FitSchema = z.object({
  masteryCriteria: z.string().trim().min(5).max(500),
  estHours: z.coerce.number().positive().max(80),
  leftOut: z.string().trim().max(800).catch(""),
  secondClass: z
    .object({
      title: z.string().trim().min(2).max(120),
      masteryCriteria: z.string().trim().min(5).max(500),
      estHours: z.coerce.number().positive().max(80),
    })
    .nullable()
    .catch(null),
});

const FIT_SYSTEM = `You are OpenMente's tutor. A learner has a class on their calendar: one lesson of a goal's roadmap, with its mastery criteria (what the lesson teaches and what its check, practice and grade hold the learner to) and the hours it needs. That class has less time than its goals need, or more time, and you propose goals for the time there is.

You are given the lesson's title, what mastering it means now, its current hours, the hours it has on the calendar (the time the learner has for it), and its goal.

Reply with one JSON object in a \`\`\`json code block:
{"masteryCriteria": "...", "estHours": 1, "leftOut": "one or two plain sentences of what is left out, or empty", "secondClass": {"title": "...", "masteryCriteria": "...", "estHours": 2} or null}

Rules:
- If it has less time: narrow what mastering it means so it can be taught and checked in about the hours there are. Keep the core of the topic and its standard. "estHours" is the hours of the narrowed goals (about the hours there are, not more).
- Say plainly in "leftOut" what the narrowed goals leave out. If what is left out is a whole part of the topic that deserves its own lesson later, put it in "secondClass" with a short title, what mastering it means, and about how many hours it needs; otherwise "secondClass": null.
- If it has more time than its goals need: go deeper. Broaden the goals for the extra time, make "estHours" the hours there are, leave "leftOut" empty and "secondClass" null.
- Write in the learner's language, with TeX math in $...$ where needed, as the current criteria is written. Don't promise anything the app doesn't do.`;

/** Ask the tutor for goals that fit `targetHours` (CAL4). Code checks the reply: hours in range, text lengths, a unique title. */
export async function proposeClassFit(deps: LlmDeps, store: Store, conceptId: string, targetHours: number): Promise<{ proposal: FitProposal; model: string }> {
  const { goal, concept } = store.conceptWithGoal(conceptId);
  const currentHours = concept.estHours ?? 1;
  const user = [
    `Reply in: ${goal.language}.`,
    `Goal: ${JSON.stringify(goal.statement)} (a ${goal.kind} goal).`,
    `Lesson: ${JSON.stringify(concept.title)}.`,
    `What mastering it means now: ${JSON.stringify(concept.masteryCriteria)}`,
    `Its hours now: ${currentHours}.`,
    `The hours it has on the calendar: ${Math.round(targetHours * 10) / 10}.`,
    "",
    "Propose goals for the hours it has, as the JSON described.",
  ].join("\n");
  const r = await jsonCall(deps, "tutor", "tutor", FIT_SYSTEM, user, FitSchema, { maxTokens: 4_000 });
  const titles = new Set(store.concepts(goal.id).map((c) => c.title));
  let secondClass = r.value.secondClass;
  if (!r.value.leftOut || !secondClass) secondClass = null;
  if (secondClass) {
    let title = secondClass.title.trim();
    if (titles.has(title)) {
      const base = title;
      let n = 2;
      while (titles.has(`${base} (${n})`)) n++;
      title = `${base} (${n})`;
    }
    secondClass = { title, masteryCriteria: secondClass.masteryCriteria.trim(), estHours: Math.round(Math.min(80, Math.max(0.1, secondClass.estHours)) * 10) / 10 };
  }
  return {
    model: r.model,
    proposal: {
      masteryCriteria: r.value.masteryCriteria.trim(),
      estHours: Math.round(Math.min(80, Math.max(0.1, r.value.estHours)) * 10) / 10,
      leftOut: r.value.leftOut.trim(),
      secondClass,
    },
  };
}

export interface ClassFitInput {
  masteryCriteria: string;
  /** null: its hours aren't set. */
  estHours: number | null;
  lessonLength: LessonLength | null;
  /** A class left out, as a class of its own after this one. */
  secondClass?: { title: string; masteryCriteria: string; estHours: number } | null;
}

export interface ClassUndo {
  conceptId: string;
  previousMasteryCriteria: string;
  previousEstHours: number | null;
  previousLessonLength: LessonLength | null;
  addedConceptId: string | null;
  createdAt: string;
}

export function classUndo(store: Store, conceptId: string): ClassUndo | null {
  const r = store.db.get<{
    concept_id: string;
    previous_mastery_criteria: string;
    previous_est_hours: number | null;
    previous_lesson_length: LessonLength | null;
    added_concept_id: string | null;
    created_at: string;
  }>("SELECT concept_id, previous_mastery_criteria, previous_est_hours, previous_lesson_length, added_concept_id, created_at FROM calendar_class_undos WHERE concept_id = ?", conceptId);
  return r
    ? {
        conceptId: r.concept_id,
        previousMasteryCriteria: r.previous_mastery_criteria,
        previousEstHours: r.previous_est_hours,
        previousLessonLength: r.previous_lesson_length,
        addedConceptId: r.added_concept_id,
        createdAt: r.created_at,
      }
    : null;
}

/** The concept's existing milestone (for a class added after it). */
function milestoneOf(store: Store, goalId: string, conceptId: string): string | null {
  const ms = store.milestones(goalId);
  return ms.find((m) => m.conceptIds.includes(conceptId))?.id ?? ms[0]?.id ?? null;
}

/** Whether a concept has any work recorded on it: it can't be removed, and isn't removed by an undo. */
function hasWork(store: Store, conceptId: string): boolean {
  const n = (sql: string) => store.db.get<{ n: number }>(sql, conceptId)!.n;
  return (
    n("SELECT COUNT(*) AS n FROM evidence WHERE concept_id = ?") +
      n("SELECT COUNT(*) AS n FROM cards WHERE concept_id = ?") +
      n("SELECT COUNT(*) AS n FROM attempts a JOIN items i ON i.id = a.item_id WHERE i.concept_id = ?") +
      n("SELECT COUNT(*) AS n FROM sessions WHERE started_at IS NOT NULL AND json_extract(blueprint, '$.focus.conceptId') = ?")
  ) > 0;
}

/** Lessons prepared for the old goals that nobody started go: the current unstarted, queued, and set aside (CAL4). */
export function discardLessonsForConcept(store: Store, goalId: string, conceptId: string): number {
  let removed = 0;
  for (const q of store.lessonQueue().filter((x) => x.kind === "lesson" && x.goalId === goalId && x.conceptId === conceptId)) {
    if (q.sessionId) {
      const r = store.db.run("UPDATE sessions SET status = 'discarded' WHERE id = ? AND status IN ('ready','preparing','failed')", q.sessionId);
      removed += r.changes;
    }
    store.db.run("DELETE FROM lesson_queue WHERE id = ?", q.id);
  }
  // Current unstarted lessons and ones set aside.
  const rows = store.db
    .all<{ id: string }>(
      "SELECT id FROM sessions WHERE goal_id = ? AND json_extract(blueprint, '$.focus.conceptId') = ? AND status IN ('ready','preparing','failed')",
      goalId,
      conceptId,
    )
    .map((r) => r.id);
  for (const id of rows) {
    const r = store.db.run("UPDATE sessions SET status = 'discarded' WHERE id = ? AND status IN ('ready','preparing','failed')", id);
    removed += r.changes;
  }
  return removed;
}

/** How many lessons prepared on this concept were never started (and will be made again after a change). */
export function oldLessonsCount(store: Store, goalId: string, conceptId: string): number {
  const sessions = store.db.get<{ n: number }>(
    "SELECT COUNT(DISTINCT id) AS n FROM sessions WHERE goal_id = ? AND json_extract(blueprint, '$.focus.conceptId') = ? AND status IN ('ready','preparing','failed')",
    goalId,
    conceptId,
  )!.n;
  const queue = store.lessonQueue().filter((q) => q.kind === "lesson" && q.goalId === goalId && q.conceptId === conceptId && !q.sessionId).length;
  return sessions + queue;
}

/**
 * Apply a lesson's new goals, hours, length and optionally a second class after it (CAL4): through the same roadmap
 * changes the tutor proposes, with their checks. Keeps the old values for undo, and discards unstarted lessons on it.
 */
export function applyClassFit(
  store: Store,
  now: string,
  conceptId: string,
  input: ClassFitInput,
): { lines: string[]; addedConceptId: string | null; discarded: number } {
  const { goal, concept } = store.conceptWithGoal(conceptId);
  const approved = store.db.get<{ id: number }>("SELECT id FROM plans WHERE goal_id = ? AND status = 'approved'", goal.id);
  if (!approved) throw new StateError("conflict", "This goal has no approved roadmap to change.");
  if (input.secondClass && store.concepts(goal.id).some((c) => c.title === input.secondClass!.title)) {
    throw new StateError("conflict", "This roadmap already has a concept with that title.");
  }
  const before = store.db.get<{ mastery_criteria: string; est_hours: number | null; lesson_length: LessonLength | null; pack: string; kind: "knowledge" | "skill" }>(
    "SELECT mastery_criteria, est_hours, lesson_length, pack, kind FROM concepts WHERE id = ?",
    conceptId,
  )!;
  const criteriaChanged = input.masteryCriteria.trim() !== before.mastery_criteria;
  const hoursChanged = input.estHours !== before.est_hours;
  const lengthChanged = input.lessonLength !== before.lesson_length;
  if (!criteriaChanged && !hoursChanged && !lengthChanged && !input.secondClass) throw new StateError("invalid", "Nothing would change in this lesson.");
  const lines: string[] = [];
  let addedConceptId: string | null = null;
  let discarded = 0;
  store.db.tx(() => {
    const changes: RoadmapChange[] = [];
    if (criteriaChanged || hoursChanged) {
      changes.push({
        op: "edit",
        concept: conceptId,
        ...(criteriaChanged ? { masteryCriteria: input.masteryCriteria.trim() } : {}),
        ...(hoursChanged ? { estHours: input.estHours } : {}),
      });
    }
    if (input.secondClass) {
      const milestone = milestoneOf(store, goal.id, conceptId);
      if (!milestone) throw new StateError("conflict", "This roadmap has no milestone to put the new class in.");
      const pack = (PACKS as readonly string[]).includes(before.pack) ? (before.pack as (typeof PACKS)[number]) : "general";
      changes.push({
        op: "add",
        key: "left-out",
        title: input.secondClass.title.trim(),
        masteryCriteria: input.secondClass.masteryCriteria.trim(),
        estHours: input.secondClass.estHours,
        pack,
        kind: before.kind,
        prereqs: [],
        milestone,
        after: conceptId,
      });
    }
    if (changes.length) lines.push(...changeRoadmap(store, now, goal.id, changes));
    if (input.secondClass) addedConceptId = store.concepts(goal.id).find((c) => c.title === input.secondClass!.title.trim())?.id ?? null;
    if (input.lessonLength !== undefined) {
      setLessonLength(store, conceptId, input.lessonLength);
      if (lengthChanged) lines.push(`${JSON.stringify(concept.title)}: lessons are now ${input.lessonLength ?? "by its hours"}`);
    }
    if (!changes.length) store.addJournal(goal.id, "plan", `Roadmap changed: ${lines.join("; ")}.`);
    // Unstarted lessons on the old goals go: current, queued and set aside (changeRoadmap discarded current unstarted already).
    discarded = discardLessonsForConcept(store, goal.id, conceptId);
    store.db.run(
      `INSERT INTO calendar_class_undos (concept_id, goal_id, previous_mastery_criteria, previous_est_hours, previous_lesson_length, added_concept_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(concept_id) DO UPDATE SET goal_id = excluded.goal_id, previous_mastery_criteria = excluded.previous_mastery_criteria,
         previous_est_hours = excluded.previous_est_hours, previous_lesson_length = excluded.previous_lesson_length,
         added_concept_id = excluded.added_concept_id, created_at = excluded.created_at`,
      conceptId,
      goal.id,
      before.mastery_criteria,
      before.est_hours,
      before.lesson_length,
      addedConceptId,
      now,
    );
  });
  return { lines, addedConceptId, discarded };
}

/** Undo the last fit: put back the old goals, hours and length; remove an added class while no work has been done on it. */
export function undoClassFit(store: Store, now: string, conceptId: string): { lines: string[]; removedAdded: boolean; keptAdded: boolean } {
  const undo = classUndo(store, conceptId);
  if (!undo) throw new StateError("conflict", "There is nothing to undo for this lesson.");
  const { goal, concept } = store.conceptWithGoal(conceptId);
  const current = store.db.get<{ mastery_criteria: string; est_hours: number | null; lesson_length: LessonLength | null }>(
    "SELECT mastery_criteria, est_hours, lesson_length FROM concepts WHERE id = ?",
    conceptId,
  )!;
  const added = undo.addedConceptId ? store.db.get<{ id: string; same_as: string | null }>("SELECT id, same_as FROM concepts WHERE id = ?", undo.addedConceptId) : null;
  const removeAdded = !!added && !hasWork(store, added.id) && !added.same_as && !store.hasOwnRoadmap(added.id);
  const keptAdded = !!added && !removeAdded;
  const lines: string[] = [];
  store.db.tx(() => {
    const changes: RoadmapChange[] = [];
    if (undo.previousMasteryCriteria !== current.mastery_criteria || undo.previousEstHours !== current.est_hours) {
      changes.push({
        op: "edit",
        concept: conceptId,
        ...(undo.previousMasteryCriteria !== current.mastery_criteria ? { masteryCriteria: undo.previousMasteryCriteria } : {}),
        ...(undo.previousEstHours !== current.est_hours ? { estHours: undo.previousEstHours } : {}),
      });
    }
    if (removeAdded) changes.push({ op: "remove", concept: added!.id });
    if (changes.length) {
      try {
        lines.push(...changeRoadmap(store, now, goal.id, changes));
      } catch (err) {
        if (err instanceof RoadmapChangeError) throw new StateError("conflict", err.message);
        throw err;
      }
    }
    if (undo.previousLessonLength !== current.lesson_length) {
      setLessonLength(store, conceptId, undo.previousLessonLength);
      lines.push(`${JSON.stringify(concept.title)}: lessons are back to ${undo.previousLessonLength ?? "by its hours"}`);
    }
    if (!changes.length) store.addJournal(goal.id, "plan", `Roadmap changed: ${lines.join("; ")}.`);
    discardLessonsForConcept(store, goal.id, conceptId);
    if (removeAdded) discardLessonsForConcept(store, goal.id, added!.id);
    store.db.run("DELETE FROM calendar_class_undos WHERE concept_id = ?", conceptId);
  });
  return { lines, removedAdded: removeAdded, keptAdded };
}

/** Whether this lesson's goals came from a given course or exam (CAL4 flag): what is left out may still be asked. */
export function givenGoalFlag(store: Store, goalId: string, conceptId: string): string | null {
  const plan = store.currentPlan(goalId) ?? store.db.get<{ body: string }>("SELECT body FROM plans WHERE goal_id = ? ORDER BY id DESC LIMIT 1", goalId);
  const madeFromCsv = !!plan && (("plan" in plan && (plan as { plan?: { madeFrom?: string } }).plan?.madeFrom === "csv") || String((plan as { body?: string }).body ?? "").includes('"madeFrom":"csv"'));
  const goal = store.getGoal(goalId);
  if (goal.kind === "course" || goal.kind === "exam" || madeFromCsv) {
    return "This goal is a course or exam from a syllabus or CSV: an exam may still ask for what is left out.";
  }
  if (store.sources(goalId).some((s) => s.kind === "syllabus" || s.kind === "exam_spec")) {
    return "This goal was planned from your syllabus or exam specification: an exam may still ask for what is left out.";
  }
  const exams = store.db.all<{ scope: string; title: string }>("SELECT scope_concept_ids AS scope, title FROM external_events WHERE goal_id = ? AND kind = 'exam'", goalId);
  for (const e of exams) {
    try {
      const scope = JSON.parse(e.scope) as string[];
      if (Array.isArray(scope) && scope.includes(conceptId)) return `An exam covers this lesson (“${e.title}”): it may still ask for what is left out.`;
    } catch {
      /* ignore malformed old scope */
    }
  }
  return null;
}

/** Whether a lesson was started or studied on this concept (its text stays as it was). */
export function conceptStarted(store: Store, goalId: string, conceptId: string): boolean {
  return !!store.db.get("SELECT 1 FROM sessions WHERE goal_id = ? AND started_at IS NOT NULL AND json_extract(blueprint, '$.focus.conceptId') = ? LIMIT 1", goalId, conceptId);
}

export function conceptHasWork(store: Store, conceptId: string): boolean {
  return hasWork(store, conceptId);
}

export function isProficient(concept: Parameters<typeof atLeastProficient>[0]): boolean {
  return atLeastProficient(concept);
}
