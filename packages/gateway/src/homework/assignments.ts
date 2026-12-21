import { z } from "zod";
import { StateError, type Store } from "../state/store.ts";

/**
 * Homework (HW1a, D170): an assignment of a goal, for one of its lessons (a concept) or none, from its material's text
 * (a PDF's, read in the browser, or pasted). Its questions are split out by code from the material's numbering, and
 * the learner corrects the split; each question keeps the learner's working. Nothing is graded here: an uploaded
 * assignment is handed in to the teacher, and no grade comes back (D170).
 */

export const MAX_MATERIAL = 200_000;
export const MAX_QUESTIONS = 60;
const MAX_PROMPT = 8000;
const MAX_WORKING = 20_000;

export interface AssignmentQuestion {
  label: string;
  prompt: string;
  working: string;
}

export interface AssignmentSummary {
  id: number;
  title: string;
  /** The day it is due (YYYY-MM-DD), or none. */
  due: string | null;
  graded: boolean;
  conceptId: string | null;
  /** The lesson it is for, by its concept's title. */
  lesson: string | null;
  questions: number;
  /** Questions with working written. */
  worked: number;
  createdAt: string;
}

export interface Assignment extends AssignmentSummary {
  goalId: string;
  /** What comes before its first question (its instructions). */
  intro: string;
  questionList: AssignmentQuestion[];
}

export const QuestionSchema = z.strictObject({
  label: z.string().trim().min(1).max(20),
  prompt: z.string().trim().min(1).max(MAX_PROMPT),
  working: z.string().max(MAX_WORKING).default(""),
});

export const NewAssignmentSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  conceptId: z.string().max(64).nullish(),
  material: z.string().max(MAX_MATERIAL).refine((s) => s.trim().length > 0, "The assignment has no text."),
});

export const AssignmentPatchSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  intro: z.string().max(MAX_PROMPT).optional(),
  /** The questions as the learner corrected the split (their working with them). */
  questions: z.array(QuestionSchema).min(1).max(MAX_QUESTIONS).optional(),
});

/** A line that starts a question: "3.", "3)", "(3)", "Problem 3", "Question 3:", "Exercise 3.", "Q3". */
const START = /^\s*(?:(?:problem|question|exercise|q)\s*\.?\s*(\d{1,3})\b\s*[.):]?|\((\d{1,3})\)|(\d{1,3})\s*[.)])\s*/i;

/**
 * The questions of an assignment's text, by its numbering: a question starts on a line numbered one more than the
 * last (so steps numbered inside a question, which start again from 1, stay in it); what comes before the first is
 * its intro. With no numbering, the whole text is one question.
 */
export function splitQuestions(material: string): { intro: string; questions: { label: string; prompt: string }[] } {
  const lines = material.replace(/\r\n?/g, "\n").split("\n");
  const intro: string[] = [];
  const questions: { label: string; lines: string[] }[] = [];
  let last = 0;
  for (const line of lines) {
    const m = START.exec(line);
    const n = m ? Number(m[1] ?? m[2] ?? m[3]) : NaN;
    // The first question may be numbered from 0 or 1 (a list that starts later is taken as it is).
    if (m && (last === 0 ? n <= 2 : n === last + 1) && questions.length < MAX_QUESTIONS) {
      last = n;
      questions.push({ label: String(n), lines: [line.slice(m[0].length)] });
    } else if (questions.length) questions.at(-1)!.lines.push(line);
    else intro.push(line);
  }
  const tidy = (ls: string[]) => ls.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const found = questions.map((q) => ({ label: q.label, prompt: tidy(q.lines).slice(0, MAX_PROMPT) })).filter((q) => q.prompt);
  if (!found.length) return { intro: "", questions: [{ label: "1", prompt: tidy(lines).slice(0, MAX_PROMPT) }] };
  return { intro: tidy(intro).slice(0, MAX_PROMPT), questions: found };
}

type Row = { id: number; goal_id: string; concept_id: string | null; title: string; due: string | null; graded: number; intro: string; created_at: string; lesson: string | null; questions: number; worked: number };
const SELECT = `SELECT a.id, a.goal_id, a.concept_id, a.title, a.due, a.graded, a.intro, a.created_at, c.title AS lesson,
  (SELECT COUNT(*) FROM assignment_questions q WHERE q.assignment_id = a.id) AS questions,
  (SELECT COUNT(*) FROM assignment_questions q WHERE q.assignment_id = a.id AND TRIM(q.working) != '') AS worked
  FROM assignments a LEFT JOIN concepts c ON c.id = a.concept_id`;

const summary = (r: Row): AssignmentSummary => ({ id: r.id, title: r.title, due: r.due, graded: !!r.graded, conceptId: r.concept_id, lesson: r.lesson, questions: r.questions, worked: r.worked, createdAt: r.created_at });

/** A goal's assignments, the soonest due first (those with no date last), or one lesson's. */
export function listAssignments(store: Store, goalId: string, conceptId: string | null = null): AssignmentSummary[] {
  return store.db
    .all<Row>(`${SELECT} WHERE a.goal_id = ?${conceptId ? " AND a.concept_id = ?" : ""} ORDER BY a.due IS NULL, a.due, a.created_at`, goalId, ...(conceptId ? [conceptId] : []))
    .map(summary);
}

export function getAssignment(store: Store, id: number): Assignment {
  const r = store.db.get<Row>(`${SELECT} WHERE a.id = ?`, id);
  if (!r) throw new StateError("not_found", "That assignment doesn't exist.");
  const questionList = store.db.all<AssignmentQuestion>("SELECT label, prompt, working FROM assignment_questions WHERE assignment_id = ? ORDER BY position", id);
  return { ...summary(r), goalId: r.goal_id, intro: r.intro, questionList };
}

function putQuestions(store: Store, id: number, questions: readonly AssignmentQuestion[]): void {
  store.db.run("DELETE FROM assignment_questions WHERE assignment_id = ?", id);
  questions.forEach((q, i) => store.db.run("INSERT INTO assignment_questions (assignment_id, position, label, prompt, working) VALUES (?, ?, ?, ?, ?)", id, i, q.label, q.prompt, q.working));
}

/** An assignment from its material: its questions split out by code, for the learner to correct. */
export function addAssignment(store: Store, goalId: string, input: z.infer<typeof NewAssignmentSchema>): Assignment {
  if (input.conceptId) {
    const found = store.db.get<{ goal_id: string }>("SELECT goal_id FROM concepts WHERE id = ?", input.conceptId);
    if (found?.goal_id !== goalId) throw new StateError("not_found", "That lesson isn't in this goal.");
  }
  const { intro, questions } = splitQuestions(input.material);
  const at = new Date().toISOString();
  const id = store.db.tx(() => {
    const r = store.db.run(
      "INSERT INTO assignments (goal_id, concept_id, title, due, graded, intro, material, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)",
      goalId,
      input.conceptId ?? null,
      input.title,
      input.due ?? null,
      intro,
      input.material,
      at,
      at,
    );
    const made = Number(r.lastInsertRowid);
    putQuestions(store, made, questions.map((q) => ({ ...q, working: "" })));
    return made;
  });
  return getAssignment(store, id);
}

/** Its title, due date, intro, or questions as corrected (each with its working). */
export function updateAssignment(store: Store, id: number, patch: z.infer<typeof AssignmentPatchSchema>): Assignment {
  const cur = getAssignment(store, id);
  store.db.tx(() => {
    store.db.run(
      "UPDATE assignments SET title = ?, due = ?, intro = ?, updated_at = ? WHERE id = ?",
      patch.title ?? cur.title,
      patch.due === undefined ? cur.due : patch.due,
      patch.intro ?? cur.intro,
      new Date().toISOString(),
      id,
    );
    if (patch.questions) putQuestions(store, id, patch.questions);
  });
  return getAssignment(store, id);
}

/** The learner's working on one question, saved as they write it. */
export function saveWorking(store: Store, id: number, position: number, working: string): void {
  getAssignment(store, id);
  const r = store.db.run("UPDATE assignment_questions SET working = ? WHERE assignment_id = ? AND position = ?", working.slice(0, MAX_WORKING), id, position);
  if (!r.changes) throw new StateError("not_found", "That question isn't in the assignment.");
  store.db.run("UPDATE assignments SET updated_at = ? WHERE id = ?", new Date().toISOString(), id);
}

export function deleteAssignment(store: Store, id: number): void {
  getAssignment(store, id);
  store.db.run("DELETE FROM assignments WHERE id = ?", id);
}
