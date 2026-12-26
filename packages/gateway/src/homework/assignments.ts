import { createHash } from "node:crypto";
import { z } from "zod";
import { MAX_PDF_BYTES } from "../goal/pdf.ts";
import { StateError, type Store } from "../state/store.ts";

/**
 * Homework (HW1a, D170): an assignment of a goal, for one of its lessons (a concept) or none, from its material's text
 * (a PDF's, read in the browser, or pasted). Its questions are split out by code from the material's numbering, and
 * the learner corrects the split; each question keeps the learner's working. An uploaded
 * assignment is handed in to the teacher; here its answers get feedback, as they are submitted (HW6, D192).
 */

export const MAX_MATERIAL = 200_000;
export const MAX_QUESTIONS = 60;
export const MAX_WORKING = 20_000;

export interface AssignmentQuestion {
  label: string;
  prompt: string;
  working: string;
}

/** An answer to an uploaded assignment's question as it was graded (HW6). */
export interface HomeworkGrade {
  /** The answer that was graded: the box may hold another since. */
  answer: string;
  /** From 0 to 1; null where the question can't be graded from its text (it goes by a figure). */
  score: number | null;
  feedback: string;
  model: string;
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
  /** Its pages kept as pictures (HW1b). */
  pages: number;
  /** The PDF its text was read from is kept (HW5). */
  pdf: boolean;
  /** Made by the app (HW3), and when it was handed in. */
  made: boolean;
  handedInAt: string | null;
  /** Questions with working written (of one the app made: answered). */
  worked: number;
  createdAt: string;
}

export interface Assignment extends AssignmentSummary {
  goalId: string;
  /** What comes before its first question (its instructions). */
  intro: string;
  /** `key`: the question's name on a phone's link (HW1c). */
  questionList: (AssignmentQuestion & { key: string; grade: HomeworkGrade | null; /** Its practice item, in one the app made (HW3). */ itemId: string | null })[];
}

/**
 * Each question's name on a phone's link (HW1c), from what it asks and not its place: once the split is corrected, a
 * photo sent for a question is still that question's, or no one's.
 */
function withKeys<Q extends AssignmentQuestion>(questions: Q[]): (Q & { key: string })[] {
  const seen = new Map<string, number>();
  return questions.map((q) => {
    const name = createHash("sha256").update(JSON.stringify([q.label, q.prompt])).digest("hex").slice(0, 16);
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return { ...q, key: `hw:${name}${n ? `:${n}` : ""}` };
  });
}

/** A real day, YYYY-MM-DD. */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => {
  const day = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(d);
}, "That isn't a date.");

export const QuestionSchema = z.strictObject({
  label: z.string().trim().min(1).max(20),
  prompt: z.string().trim().min(1).max(MAX_MATERIAL),
  working: z.string().max(MAX_WORKING).default(""),
  /** The question it was before it was corrected, by its key: its conversation with the tutor goes with it (HW2). */
  key: z.string().max(80).optional(),
  /** The questions joined into it, by their keys: their conversations go with it too. */
  also: z.array(z.string().max(80)).max(MAX_QUESTIONS).optional(),
});

export const NewAssignmentSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  due: Day.nullish(),
  conceptId: z.string().max(64).nullish(),
  material: z.string().max(MAX_MATERIAL).refine((s) => s.trim().length > 0, "The assignment has no text."),
});

export const AssignmentPatchSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  due: Day.nullable().optional(),
  intro: z.string().max(MAX_MATERIAL).optional(),
  /** The questions as the learner corrected the split (their working with them). */
  questions: z
    .array(QuestionSchema)
    .min(1)
    .max(MAX_QUESTIONS)
    .refine((qs) => qs.reduce((n, q) => n + q.prompt.length, 0) <= MAX_MATERIAL, "The questions are longer than an assignment can be.")
    .optional(),
});

/**
 * A line that starts a question: "Problem 3", "Question 3:", "Exercise 3.", "Q3" (a header), or "3.", "3)", "(3)".
 * A number followed by a decimal point and a digit ("3.5 kg", "1.2 Background") is not one.
 */
const START = /^(\s*)(?:(?:problem|question|exercise|q)\s*\.?\s*(\d{1,3})(?![.,]\d)\b\s*[.):]?|\((\d{1,3})\)|(\d{1,3})(?![.,]\d)\s*[.)])\s*/i;

/**
 * The questions of an assignment's text, by its numbering: a question starts on a line numbered one more than the
 * last, indented no more than the first question, so steps numbered inside a question stay in it; what comes before
 * the first is its intro. Where the text has headers ("Problem 1"), only they start questions, so a numbered list
 * of instructions isn't taken for the questions. With no numbering, the whole text is one question. Nothing is cut:
 * past the most questions, the rest stays in the last.
 */
export function splitQuestions(material: string): { intro: string; questions: { label: string; prompt: string }[] } {
  const lines = material.replace(/\r\n?/g, "\n").split("\n");
  const starts = lines.map((line) => START.exec(line));
  // Headers count once there are two of them (a stray "Q1 counts double." isn't the style of the questions); then
  // only they start questions, and otherwise none does.
  const headers = starts.filter((m) => m?.[2] !== undefined).length >= 2 && starts.some((m) => m?.[2] !== undefined && Number(m[2]) <= 1);
  const intro: string[] = [];
  const questions: { label: string; lines: string[] }[] = [];
  let last = -1;
  let indent = 0;
  // A list numbered inside the current question, from 1 (a PDF's text keeps no indentation to tell it by): its last.
  let inner = 0;
  lines.forEach((line, i) => {
    const m = starts[i];
    const n = m && (headers ? m[2] !== undefined : m[2] === undefined) ? Number(m[2] ?? m[3] ?? m[4]) : NaN;
    // The first question may be numbered from 0 or 1 (a list that starts later is taken as it is). A number that is
    // the next of both the questions and a list inside one stays in the list.
    const next = questions.length ? n === last + 1 && m![1]!.length <= indent && (!inner || n !== inner + 1) : n <= 2;
    if (next && questions.length < MAX_QUESTIONS) {
      if (!questions.length) indent = m![1]!.length;
      last = n;
      inner = 0;
      questions.push({ label: String(n), lines: [line.slice(m![0].length)] });
      return;
    }
    // (One indented deeper than the questions is told by that.)
    if (questions.length && m && Number.isFinite(n) && m[1]!.length <= indent && (n === 1 || (inner && n === inner + 1))) inner = n;
    if (questions.length) questions.at(-1)!.lines.push(line);
    else intro.push(line);
  });
  const tidy = (ls: string[]) => ls.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const found = questions.map((q) => ({ label: q.label, prompt: tidy(q.lines) })).filter((q) => q.prompt);
  if (!found.length) return { intro: "", questions: [{ label: "1", prompt: tidy(lines) }] };
  return { intro: tidy(intro), questions: found };
}

type Row = { id: number; goal_id: string; concept_id: string | null; title: string; due: string | null; graded: number; intro: string; created_at: string; lesson: string | null; questions: number; pages: number; pdf: number; worked: number; made: number; handed_in_at: string | null };
const SELECT = `SELECT a.id, a.made, a.handed_in_at, a.goal_id, a.concept_id, a.title, a.due, a.graded, a.intro, a.created_at, c.title AS lesson,
  (SELECT COUNT(*) FROM assignment_questions q WHERE q.assignment_id = a.id) AS questions,
  (SELECT COUNT(*) FROM assignment_questions q WHERE q.assignment_id = a.id AND (TRIM(q.working) != '' OR EXISTS (SELECT 1 FROM attempts t WHERE t.item_id = q.item_id AND t.kind = 'answer'))) AS worked,
  (SELECT COUNT(*) FROM assignment_files f WHERE f.assignment_id = a.id) AS pages,
  EXISTS (SELECT 1 FROM assignment_pdfs p WHERE p.assignment_id = a.id) AS pdf
  FROM assignments a LEFT JOIN concepts c ON c.id = a.concept_id`;

const summary = (r: Row): AssignmentSummary => ({ id: r.id, title: r.title, due: r.due, graded: !!r.graded, conceptId: r.concept_id, lesson: r.lesson, questions: r.questions, pages: r.pages, pdf: !!r.pdf, worked: r.worked, made: !!r.made, handedInAt: r.handed_in_at, createdAt: r.created_at });

/** A goal's assignments, the soonest due first (those with no date last), or one lesson's. */
export function listAssignments(store: Store, goalId: string, conceptId: string | null = null): AssignmentSummary[] {
  return store.db
    .all<Row>(`${SELECT} WHERE a.goal_id = ?${conceptId ? " AND a.concept_id = ?" : ""} ORDER BY a.due IS NULL, a.due, a.created_at`, goalId, ...(conceptId ? [conceptId] : []))
    .map(summary);
}

export function getAssignment(store: Store, id: number): Assignment {
  const r = store.db.get<Row>(`${SELECT} WHERE a.id = ?`, id);
  if (!r) throw new StateError("not_found", "That assignment doesn't exist.");
  const questionList = withKeys(store.db.all<AssignmentQuestion & { itemId: string | null; grade: string | null }>("SELECT label, prompt, working, item_id AS itemId, grade FROM assignment_questions WHERE assignment_id = ? ORDER BY position", id)).map((q) => ({ ...q, grade: q.grade ? (JSON.parse(q.grade) as HomeworkGrade) : null }));
  return { ...summary(r), goalId: r.goal_id, intro: r.intro, questionList };
}

/** The conversations with the tutor follow their questions as corrected (HW2): each question's new key; one removed takes its own along. */
function followQuestions(store: Store, id: number, was: readonly (readonly string[])[]): void {
  const now = getAssignment(store, id).questionList.map((q) => q.key);
  const to = new Map(was.flatMap((keys, i) => keys.map((k) => [k, now[i]!] as const)));
  // Only where nothing says which was which does a question keep its conversation by its name alone.
  const named = to.size > 0;
  for (const m of store.db.all<{ id: number; key: string }>("SELECT id, question_key AS key FROM assignment_messages WHERE assignment_id = ?", id)) {
    const key = to.get(m.key) ?? (!named && now.includes(m.key) ? m.key : null);
    if (key === null) store.db.run("DELETE FROM assignment_messages WHERE id = ?", m.id);
    else if (key !== m.key) store.db.run("UPDATE assignment_messages SET question_key = ? WHERE id = ?", key, m.id);
  }
}

function putQuestions(store: Store, id: number, questions: readonly (AssignmentQuestion & { key?: string | undefined })[]): void {
  // A grade stays with its question while what it asks is the same (HW6).
  const graded = new Map(getAssignment(store, id).questionList.map((q) => [q.key, q]));
  const gradeOf = (q: { key?: string | undefined; prompt: string }) => {
    const was = q.key ? graded.get(q.key) : undefined;
    return was?.grade && was.prompt === q.prompt ? JSON.stringify(was.grade) : null;
  };
  store.db.run("DELETE FROM assignment_questions WHERE assignment_id = ?", id);
  questions.forEach((q, i) => store.db.run("INSERT INTO assignment_questions (assignment_id, position, label, prompt, working, grade) VALUES (?, ?, ?, ?, ?, ?)", id, i, q.label, q.prompt, q.working, gradeOf(q)));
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
  if (cur.made && patch.questions) throw new StateError("conflict", "An assignment the app made can't have its questions changed.");
  store.db.tx(() => {
    store.db.run(
      "UPDATE assignments SET title = ?, due = ?, intro = ?, updated_at = ? WHERE id = ?",
      patch.title ?? cur.title,
      patch.due === undefined ? cur.due : patch.due,
      patch.intro ?? cur.intro,
      new Date().toISOString(),
      id,
    );
    if (patch.questions) {
      putQuestions(store, id, patch.questions);
      followQuestions(store, id, patch.questions.map((q) => [q.key, ...(q.also ?? [])].filter((k): k is string => !!k)));
    }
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
  const a = getAssignment(store, id);
  // Problems made for it and never handed in were not counted: they go with it (HW3).
  if (a.made && !a.handedInAt) for (const q of a.questionList) if (q.itemId) store.db.run("UPDATE items SET retired_at = ? WHERE id = ?", new Date().toISOString(), q.itemId);
  store.db.run("DELETE FROM assignments WHERE id = ?", id);
}

/** The most pages an assignment keeps, and how large one may be (a JPEG, as the page makes them). */
export const MAX_PAGES = 20;
export const PAGE_BYTES = 1_200_000;

/** A JPEG of a page: refused when it isn't one, or is too small or large to be a page. */
export function pageJpeg(base64: string): Buffer {
  const data = Buffer.from(base64, "base64");
  if (data.length < 100 || data.length > PAGE_BYTES || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw new StateError("invalid", "That page couldn't be used: it isn't a picture, or is too large.");
  return data;
}

/**
 * Page `position` (from 0) of an assignment: the next one, or one sent again (its first answer was lost), which takes
 * its own place. Its number of pages now.
 */
export function putPage(store: Store, id: number, position: number, jpeg: Buffer): number {
  getAssignment(store, id);
  return store.db.tx(() => {
    const n = store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM assignment_files WHERE assignment_id = ?", id)!.n;
    if (position >= MAX_PAGES) throw new StateError("conflict", `An assignment keeps at most ${MAX_PAGES} pages.`);
    if (position > n) throw new StateError("invalid", "The pages before that one haven't been sent.");
    store.db.run("INSERT OR REPLACE INTO assignment_files (assignment_id, position, data) VALUES (?, ?, ?)", id, position, jpeg);
    return Math.max(n, position + 1);
  });
}

/** Page `position` (from 0) of an assignment, as its JPEG. */
export function getPage(store: Store, id: number, position: number): Buffer {
  const row = store.db.get<{ data: Uint8Array }>("SELECT data FROM assignment_files WHERE assignment_id = ? AND position = ?", id, position);
  if (!row) throw new StateError("not_found", "That page isn't in the assignment.");
  return Buffer.from(row.data);
}

/** Keep the PDF an assignment was read from (HW5), in place of any it had: base64, as a course's is sent. */
export function putPdf(store: Store, id: number, base64: string): void {
  if (getAssignment(store, id).made) throw new StateError("conflict", "An assignment the app made has no PDF.");
  const data = Buffer.from(base64, "base64");
  if (data.length > MAX_PDF_BYTES) throw new StateError("invalid", "That PDF is over 30 MB.");
  if (!data.subarray(0, 1024).includes("%PDF-")) throw new StateError("invalid", "That file isn't a PDF.");
  store.db.run("INSERT OR REPLACE INTO assignment_pdfs (assignment_id, data) VALUES (?, ?)", id, data);
}

export function getPdf(store: Store, id: number): Buffer {
  const row = store.db.get<{ data: Uint8Array }>("SELECT data FROM assignment_pdfs WHERE assignment_id = ?", id);
  if (!row) throw new StateError("not_found", "The assignment's PDF isn't kept.");
  return Buffer.from(row.data);
}
