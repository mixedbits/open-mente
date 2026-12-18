import type { Db } from "../state/db.ts";
import type { VerifiedLesson } from "./lesson.ts";

/**
 * The versions of a lesson (LC1, D141). Each change the tutor makes, each restore and each correction after a report
 * keeps a version; the first change first keeps the lesson as built. A version holds the lesson's text only: its check
 * questions, objectives and flashcards are the lesson's own and never change, whichever version is shown.
 */

/** The parts of a lesson that can change, and so are kept in a version. */
export type LessonText = Pick<VerifiedLesson, "intro" | "explore" | "sections" | "workedExamples" | "keyIdeas" | "commonMistakes">;

export type VersionKind = "built" | "change" | "restore" | "report";

export interface LessonVersion {
  n: number;
  kind: VersionKind;
  /** What the learner asked for (a change). */
  asked: string | null;
  summary: string;
  /** The version a restore brought back. */
  fromN: number | null;
  /** The tutor's reply that made a change. */
  messageId: number | null;
  madeAt: string;
}

/** What a version keeps of a lesson. */
export function textOf(lesson: VerifiedLesson): LessonText {
  return { intro: lesson.intro, explore: lesson.explore, sections: lesson.sections, workedExamples: lesson.workedExamples, keyIdeas: lesson.keyIdeas, commonMistakes: lesson.commonMistakes };
}

/** The lesson with a version's text in place of its own: everything else (its checks above all) is the lesson's. */
export function withText(lesson: VerifiedLesson, text: LessonText): VerifiedLesson {
  return { ...lesson, ...text };
}

/**
 * The lesson with what grading reads frozen as it was built (LC1): the key ideas the graders hold answers to, and the
 * headings a teach-back's gaps point back to. Taken from version 1 when there is one (a lesson changed before this was
 * kept), else from the lesson as it is, before its first change. Once frozen, it stays through every change and restore.
 */
export function withGradingFrozen(db: Db, sessionId: string, lesson: VerifiedLesson): VerifiedLesson {
  if (lesson.grading) return lesson;
  const built = versionText(db, sessionId, 1) ?? lesson;
  return { ...lesson, grading: { keyIdeas: built.keyIdeas, places: built.sections.map((s) => s.heading) } };
}

interface VersionRow {
  n: number;
  kind: VersionKind;
  asked: string | null;
  summary: string;
  from_n: number | null;
  message_id: number | null;
  made_at: string;
}

const toVersion = (r: VersionRow): LessonVersion => ({ n: r.n, kind: r.kind, asked: r.asked, summary: r.summary, fromN: r.from_n, messageId: r.message_id, madeAt: r.made_at });

/** A lesson's versions, oldest first; empty until its text is first changed. */
export function lessonVersions(db: Db, sessionId: string): LessonVersion[] {
  return db.all<VersionRow>("SELECT n, kind, asked, summary, from_n, message_id, made_at FROM lesson_versions WHERE session_id = ? ORDER BY n", sessionId).map(toVersion);
}

/** One version's text, or null when there is no such version. */
export function versionText(db: Db, sessionId: string, n: number): LessonText | null {
  const row = db.get<{ lesson: string }>("SELECT lesson FROM lesson_versions WHERE session_id = ? AND n = ?", sessionId, n);
  return row ? (JSON.parse(row.lesson) as LessonText) : null;
}

/** What the first version is called: the lesson as built, or as built and corrected after reports (L2). */
function builtSummary(reported: boolean): string {
  if (reported) return "As built, with corrections from reports";
  return "As built";
}

export interface NewVersion {
  kind: Exclude<VersionKind, "built">;
  summary: string;
  asked?: string | null;
  fromN?: number | null;
  messageId?: number | null;
  model?: string | null;
}

/**
 * Keeps a new version of the lesson: `after` with what made it. The first one also keeps `before` as version 1, the
 * lesson as built. Call inside the transaction that saves the lesson.
 */
export function keepVersion(db: Db, sessionId: string, before: VerifiedLesson, after: VerifiedLesson, made: NewVersion, at: string, reported = false): LessonVersion {
  const last = db.get<{ n: number }>("SELECT MAX(n) AS n FROM lesson_versions WHERE session_id = ?", sessionId)?.n ?? 0;
  let n = last;
  if (!last) {
    n = 1;
    insert(db, sessionId, { n, kind: "built", lesson: textOf(before), asked: null, summary: builtSummary(reported), fromN: null, messageId: null, model: null, at });
  }
  n += 1;
  insert(db, sessionId, { n, kind: made.kind, lesson: textOf(after), asked: made.asked ?? null, summary: made.summary, fromN: made.fromN ?? null, messageId: made.messageId ?? null, model: made.model ?? null, at });
  return { n, kind: made.kind, asked: made.asked ?? null, summary: made.summary, fromN: made.fromN ?? null, messageId: made.messageId ?? null, madeAt: at };
}

function insert(db: Db, sessionId: string, v: { n: number; kind: VersionKind; lesson: LessonText; asked: string | null; summary: string; fromN: number | null; messageId: number | null; model: string | null; at: string }): void {
  db.run(
    "INSERT INTO lesson_versions (session_id, n, kind, lesson, asked, summary, from_n, message_id, model, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    sessionId,
    v.n,
    v.kind,
    JSON.stringify(v.lesson),
    v.asked,
    v.summary,
    v.fromN,
    v.messageId,
    v.model,
    v.at,
  );
}
