import type { WrittenProblem } from "../api/worksheet-make.ts";
import { publicItem } from "../api/practice-shared.ts";
import { bandOf } from "../learner/band.ts";
import type { BaseItem } from "../packs/types.ts";
import { StateError, type Store } from "../state/store.ts";
import { getAssignment, type Assignment } from "./assignments.ts";

/**
 * Assignments the app makes (HW3, D170): proved practice problems, written as a worksheet's are, kept as the
 * assignment's questions. Until it is handed in they are held as an open check's are (the answer kept and changeable,
 * nothing of how it went shown, no solution). Handing it in counts each answer as practice's and shows them.
 */

/** A problem as its question reads, with its choices: what the homework tutor is told of it. */
function promptOf(item: BaseItem & { options?: string[] }): string {
  return item.options?.length ? `${item.prompt}\n\n${item.options.map((o) => `- ${o}`).join("\n")}` : item.prompt;
}

/** The written problems kept as an assignment's: stored as items, one question each. */
export function addMadeAssignment(store: Store, goalId: string, to: { title: string; due: string | null; conceptId: string | null }, made: readonly WrittenProblem[]): Assignment {
  const at = new Date().toISOString();
  const id = store.db.tx(() => {
    const r = store.db.run("INSERT INTO assignments (goal_id, concept_id, title, due, graded, made, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1, ?, ?)", goalId, to.conceptId, to.title, to.due, at, at);
    const assignment = Number(r.lastInsertRowid);
    made.forEach((m, i) => {
      const itemId = store.addItem(m.conceptId, m.pack, m.item.type, m.item, m.item.difficulty, m.model);
      store.db.run("INSERT INTO assignment_questions (assignment_id, position, label, prompt, item_id) VALUES (?, ?, ?, ?, ?)", assignment, i, String(i + 1), promptOf(m.item), itemId);
    });
    return assignment;
  });
  return getAssignment(store, id);
}

/** What the page shows of one the app made: its problems, and the age band they are laid out for (D101), as a worksheet's. */
export function madeView(store: Store, a: Assignment) {
  return { items: madeItems(store, a), band: bandOf(store.getGoal(a.goalId).audienceGrade)?.id ?? null };
}

/** The problems of an assignment the app made, as the page shows them: in its questions' order. */
export function madeItems(store: Store, a: Assignment) {
  return a.questionList.map((q) => (q.itemId ? publicItem(store.item(q.itemId)) : null));
}

/**
 * Hand it in: its answers count from now, the latest of each, and the solutions show. A problem left blank counts as
 * one whose solution was looked at: not known.
 */
export function handIn(store: Store, id: number): Assignment {
  const a = getAssignment(store, id);
  if (!a.made) throw new StateError("conflict", "That assignment is handed in to your teacher, not here.");
  if (a.handedInAt) throw new StateError("conflict", "It has been handed in already.");
  const at = new Date().toISOString();
  store.db.tx(() => {
    store.db.run("UPDATE assignments SET handed_in_at = ?, updated_at = ? WHERE id = ?", at, at, id);
    let right = 0;
    for (const q of a.questionList) {
      if (!q.itemId) continue;
      const item = store.item(q.itemId);
      const first = item.attempts[0];
      if (!first) {
        store.recordAttempt(item.id, { kind: "reveal", response: null, score: 0, correct: false, feedback: "Not answered when it was handed in.", grader: "deterministic" });
        continue;
      }
      if (first.correct) right++;
      store.countAnswer(item, { kind: first.kind, score: first.score, grader: first.model ? "llm" : "deterministic" });
    }
    store.addJournal(a.goalId, "practice", `Handed in "${a.title}": ${right} of ${a.questionList.length} right.`);
  });
  return getAssignment(store, id);
}

/** The proved answers of an assignment not handed in yet: the homework tutor's replies are kept clear of them. */
export function provedAnswers(store: Store, a: Assignment): string[] {
  if (!a.made || a.handedInAt) return [];
  return a.questionList.flatMap((q) => {
    if (!q.itemId) return [];
    // (A choice's options are in the question the tutor is told: which of them is right is the reviewer's to guard.)
    const { answer } = store.item(q.itemId).body as { answer?: unknown };
    return typeof answer === "string" || typeof answer === "number" ? [String(answer).trim()] : [];
  });
}

/** Maths as it is written, one way: `3*x**2`, `$3x^{2}$` and `3x^2` alike; `1,250` as `1250`; `\\frac{1}{2}` as `1/2`. */
const flat = (s: string) =>
  s
    .toLowerCase()
    .replace(/\u2212/g, "-")
    .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1/$2")
    .replace(/\\(cdot|times)/g, "*")
    .replace(/\$|\\[()[\]]|[{}]/g, "")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    // A product's `*` before a letter or a bracket, as maths leaves it out; between two numbers it stays. Not italics.
    .replace(/(?<=[\p{L}\p{N})])(?:\*| \* )(?=[\p{L}(])/gu, "")
    .replace(/(?<=\S) \* (?=\S)/g, "*")
    .replace(/(?<=\S) ([+\-/^=]) (?=\S)/g, "$1")
    .replace(/\s+/g, " ");

/**
 * A proved answer the reply holds, or null: as a word of its own, and not one the questions or the learner's working
 * already hold. (A single character is left to the reviewer: every numbered list has a 1.)
 */
export function answerHeld(reply: string, answers: readonly string[], known: string): string | null {
  // A power written `**` in an answer; in a reply `**` may be bold too, so it is read both ways.
  const has = (text: string, answer: string) => {
    const want = flat(answer.replace(/\*\*/g, "^")).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const word = new RegExp(`(?<![\\p{L}\\p{N}.])${want}(?![\\p{L}\\p{N}]|\\.\\p{N})`, "u");
    // Italics round a word come off too.
    const plain = text.replace(/\*\*/g, "").replace(/(?<![\p{L}\p{N})])\*|\*(?![\p{L}\p{N}(])/gu, " ");
    return [plain, text.replace(/\*\*/g, "^")].some((t) => word.test(flat(t)));
  };
  return answers.find((a) => a.length > 1 && has(reply, a) && !has(known, a)) ?? null;
}
