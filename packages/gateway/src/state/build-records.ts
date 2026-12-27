import { createHash } from "node:crypto";
import type { BuildStep, CodeStep, ModelStep } from "../models/build-record.ts";
import type { BuiltHow } from "../models/chosen-prompt.ts";
import type { Db } from "./db.ts";

/**
 * How what a model makes was made (PX1, PX2, D137): a record of each build's steps, by version. A lesson's versions are
 * counted on its concept, a roadmap's on its goal, and the last five are kept. A batch of practice problems, a
 * worksheet, a check and a connection question are each made once: each is its own version 1. Text is kept whole, as it was sent;
 * long text is stored once by its hash and shared by the records that sent it.
 */

/** Versions kept of one lesson or roadmap. */
export const VERSIONS_KEPT = 5;

/** Text this long or longer is stored by its hash; shorter text is kept in the step itself. */
const LONG_TEXT = 1000;

/**
 * The most of one text that is kept: past it the end is left out, with a marker. Far more than any prompt the app
 * makes (a lesson's request with a whole course document is about 100,000 characters); it only bounds the database.
 */
export const TEXT_CAP = 400_000;

export const RECORD_KINDS = ["lesson", "plan", "practice", "worksheet", "checkpoint", "extension", "space_goals", "suggestions", "syllabus", "connection"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

/** A text as a step keeps it: inline, or by its hash in `prompt_texts`. */
type StoredText = { text: string } | { hash: string; size: number };

/**
 * A message as a step keeps it: its pieces in order, joined back exactly as they were. Each block of material it was
 * sent (a source, notes, a document's pages) is a piece of its own, by its hash, so the same material sent again (the
 * next version, a retry, the simpler rewrite) is stored once, whatever text around it changed.
 */
interface StoredMessage {
  role: string;
  parts: StoredText[];
}

interface StoredModelStep extends Omit<ModelStep, "system" | "messages" | "reply"> {
  system: StoredText;
  messages: StoredMessage[];
  reply: StoredText;
}

type StoredStep = StoredModelStep | CodeStep;

/** One version, as listed. */
export interface RecordVersion {
  id: number;
  version: number;
  createdAt: string;
  model: string | null;
  how: string;
  /** The version its prompt was taken from (PX3), while that one is kept. */
  fromVersion: number | null;
}

/** One version with its steps, their text read back. */
export interface BuildRecord extends RecordVersion {
  kind: RecordKind;
  /** Null for a syllabus: it is every learner's. */
  goalId: string | null;
  sessionId: string | null;
  planId: number | null;
  steps: BuildStep[];
}

export interface NewRecord {
  kind: RecordKind;
  /** Null for a syllabus, which belongs to no goal and no learner. */
  goalId: string | null;
  /**
   * What versions are counted on: the lesson's concept; the goal, for a roadmap, its additions, a space's goals and
   * suggested resources; the syllabus's subject. For what is made once, the thing itself.
   */
  subject: string;
  /** What the record is about: it goes when that goes. */
  sessionId?: string;
  planId?: number;
  conceptId?: string;
  worksheetId?: string;
  assessmentId?: string;
  extensionId?: number;
  subfieldId?: string;
  connectionId?: number;
  /** The model that wrote the main step. */
  model: string | null;
  steps: BuildStep[];
  /** How it was built (PX3): fresh when not said. */
  how?: BuiltHow;
  /** The version its prompt was taken from (PX3). */
  fromRecordId?: number | null;
}

interface RecordRow {
  id: number;
  kind: RecordKind;
  goal_id: string | null;
  session_id: string | null;
  plan_id: number | null;
  version: number;
  how: string;
  from_record_id: number | null;
  model: string | null;
  steps: string;
  created_at: string;
}

function capped(text: string): string {
  if (text.length <= TEXT_CAP) return text;
  return `${text.slice(0, TEXT_CAP)}\n… ${text.length - TEXT_CAP} characters left out …`;
}

/** A piece of a prompt's text: material it was sent fenced, or the text around it. */
export interface TextPiece {
  text: string;
  material: boolean;
}

/** Where a fenced block of material starts, and the line that ends it: "<<<source …" to "source>>>", "--- Title (kind) ---" to "--- end of Title ---". */
function fenceEnd(line: string): ((line: string) => boolean) | null {
  const angled = /^<<<(\w+)/.exec(line);
  if (angled) return (l) => l.trim() === `${angled[1]}>>>`;
  const dashed = /^--- (.+) ---$/.exec(line);
  if (!dashed || dashed[1]!.startsWith("end of ")) return null;
  const title = dashed[1]!;
  return (l) => l.startsWith("--- end of ") && l.endsWith(" ---") && title.startsWith(l.slice("--- end of ".length, -" ---".length));
}

/** A prompt's text cut into pieces, its fenced material apart; the pieces joined are the text, exactly. */
export function textPieces(text: string): TextPiece[] {
  const lines = text.split("\n");
  // Where each line starts in the text.
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const pieces: TextPiece[] = [];
  let from = 0;
  let i = 0;
  while (i < lines.length) {
    const isEnd = fenceEnd(lines[i]!);
    const end = isEnd ? lines.findIndex((l, k) => k > i && isEnd(l)) : -1;
    if (end < 0) {
      i++;
      continue;
    }
    const blockStart = starts[i]!;
    const blockEnd = starts[end]! + lines[end]!.length;
    if (blockStart > from) pieces.push({ text: text.slice(from, blockStart), material: false });
    pieces.push({ text: text.slice(blockStart, blockEnd), material: true });
    from = blockEnd;
    i = end + 1;
  }
  if (from < text.length || pieces.length === 0) pieces.push({ text: text.slice(from), material: false });
  return pieces;
}

/** Keeps texts while a record is written: each long one once, by its hash. */
class TextKeeper {
  readonly hashes = new Set<string>();
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Text already capped. Material is always kept by its hash, so that it is shared; other text only when it is long. */
  keep(text: string, material = false): StoredText {
    if (!material && text.length < LONG_TEXT) return { text };
    const hash = createHash("sha256").update(text).digest("hex");
    if (!this.hashes.has(hash)) {
      this.#db.run("INSERT OR IGNORE INTO prompt_texts (hash, text, size) VALUES (?, ?, ?)", hash, text, text.length);
      this.hashes.add(hash);
    }
    return { hash, size: text.length };
  }
}

function storedStep(step: BuildStep, texts: TextKeeper): StoredStep {
  if (step.kind === "code") return step;
  return {
    ...step,
    system: texts.keep(capped(step.system)),
    messages: step.messages.map((m) => ({ role: m.role, parts: textPieces(capped(m.text)).map((p) => texts.keep(p.text, p.material)) })),
    reply: texts.keep(capped(step.reply)),
  };
}

/**
 * Keep the record of a build that was saved: the next version of its subject. Versions past the last five go, and
 * any text no record uses any more (theirs, or one whose lesson or roadmap was deleted since) goes with them.
 */
export function saveBuildRecord(db: Db, record: NewRecord, now: string = new Date().toISOString()): number {
  return db.tx(() => {
    const last = db.get<{ version: number | null }>("SELECT MAX(version) AS version FROM build_records WHERE kind = ? AND subject = ?", record.kind, record.subject);
    const version = (last?.version ?? 0) + 1;
    const texts = new TextKeeper(db);
    const steps = record.steps.map((s) => storedStep(s, texts));
    const id = Number(
      db.run(
        `INSERT INTO build_records (learner_id, goal_id, kind, subject, session_id, plan_id, concept_id, worksheet_id, assessment_id, extension_id, subfield_id, connection_id, version, how, from_record_id, model, steps, created_at)
         VALUES ((SELECT learner_id FROM goals WHERE id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        record.goalId,
        record.goalId,
        record.kind,
        record.subject,
        record.sessionId ?? null,
        record.planId ?? null,
        record.conceptId ?? null,
        record.worksheetId ?? null,
        record.assessmentId ?? null,
        record.extensionId ?? null,
        record.subfieldId ?? null,
        record.connectionId ?? null,
        version,
        record.how ?? "fresh",
        record.fromRecordId ?? null,
        record.model,
        JSON.stringify(steps),
        now,
      ).lastInsertRowid,
    );
    for (const hash of texts.hashes) db.run("INSERT INTO build_record_texts (record_id, hash) VALUES (?, ?)", id, hash);
    db.run("DELETE FROM build_records WHERE kind = ? AND subject = ? AND version <= ?", record.kind, record.subject, version - VERSIONS_KEPT);
    forgetUnusedTexts(db);
    return id;
  });
}

/** Keep a build's record (`saveBuildRecord`), saying (not throwing) if it can't be: it never fails the build it is about. Its id, or null. */
export function keepRecord(db: Db, record: NewRecord): number | null {
  try {
    return saveBuildRecord(db, record);
  } catch (err) {
    console.error(`[records] couldn't keep how a ${record.kind} was made: ${(err as Error).message}`);
    return null;
  }
}

/** Where what a batch made is kept, by its kind: each row is marked with the batch's record. */
const BATCH_TABLES = {
  practice: "items",
  suggestions: "library_sources",
} as const;

/**
 * Keep the record of a batch (PX2): practice problems, or suggested resources, made by one call. Each of what it made
 * is marked as made in it, so the page can say how each batch was made. Nothing for a batch that made nothing. Never
 * throws.
 */
export function keepBatchRecord(db: Db, record: Omit<NewRecord, "subject"> & { kind: keyof typeof BATCH_TABLES }, ids: readonly (string | number)[]): void {
  const first = ids[0];
  if (first === undefined) return;
  // Each batch is made once: the first thing it made names it.
  const id = keepRecord(db, { ...record, subject: String(first) });
  if (id === null) return;
  try {
    const marks = ids.map(() => "?").join(",");
    db.run(`UPDATE ${BATCH_TABLES[record.kind]} SET record_id = ? WHERE id IN (${marks})`, id, ...ids);
  } catch (err) {
    console.error(`[records] couldn't mark what a ${record.kind} batch made: ${(err as Error).message}`);
  }
}

/** Text no record uses any more goes. */
export function forgetUnusedTexts(db: Db): void {
  db.run("DELETE FROM prompt_texts WHERE hash NOT IN (SELECT hash FROM build_record_texts)");
}

/** Only the learner shown's records are read; and a syllabus's, which is every learner's. */
const MINE = "(learner_id = (SELECT id FROM learners WHERE current = 1) OR kind = 'syllabus')";

/** The record a lesson was made with, if one was kept (and it is the learner shown's). */
export function recordOfSession(db: Db, sessionId: string): BuildRecord | null {
  const row = db.get<RecordRow>(`SELECT * FROM build_records WHERE session_id = ? AND ${MINE} ORDER BY version DESC LIMIT 1`, sessionId);
  return row ? readRecord(db, row) : null;
}

/** The record a roadmap draft was made with, if one was kept (and it is the learner shown's). */
export function recordOfPlan(db: Db, planId: number): BuildRecord | null {
  const row = db.get<RecordRow>(`SELECT * FROM build_records WHERE plan_id = ? AND ${MINE} ORDER BY version DESC LIMIT 1`, planId);
  return row ? readRecord(db, row) : null;
}

/**
 * The column that names what a record of each kind is about, as the page asks for it (PX2): a batch of problems or of
 * suggested resources by its record's own id, a space's goals by the goal (its latest version).
 */
const NAMED_BY: Record<RecordKind, string> = {
  lesson: "session_id",
  plan: "plan_id",
  practice: "id",
  worksheet: "worksheet_id",
  checkpoint: "assessment_id",
  extension: "extension_id",
  space_goals: "goal_id",
  suggestions: "id",
  syllabus: "subfield_id",
  connection: "connection_id",
};

/** The latest record of a kind about what `id` names, if one was kept (and it is the learner shown's). */
export function recordOf(db: Db, kind: RecordKind, id: string): BuildRecord | null {
  const row = db.get<RecordRow>(`SELECT * FROM build_records WHERE kind = ? AND ${NAMED_BY[kind]} = ? AND ${MINE} ORDER BY version DESC LIMIT 1`, kind, id);
  return row ? readRecord(db, row) : null;
}

/** The latest roadmap record of a goal made while a queue item's build ran (from `since` to `until`), for any learner. */
export function latestPlanRecord(db: Db, goalId: string, since: string | null, until: string | null): BuildRecord | null {
  const row = db.get<RecordRow>(
    "SELECT * FROM build_records WHERE kind = 'plan' AND goal_id = ? AND created_at >= ? AND created_at <= ? ORDER BY id DESC LIMIT 1",
    goalId,
    since ?? "",
    // (An ISO time is always before this.)
    until ?? "9999",
  );
  return row ? readRecord(db, row) : null;
}

/** The record a lesson was made with, for any learner (the queue's Model output). */
export function anyRecordOfSession(db: Db, sessionId: string): BuildRecord | null {
  const row = db.get<RecordRow>("SELECT * FROM build_records WHERE session_id = ? ORDER BY version DESC LIMIT 1", sessionId);
  return row ? readRecord(db, row) : null;
}

/** The versions kept of the subject a record is about, newest first. */
export function versionsOf(db: Db, record: BuildRecord): RecordVersion[] {
  const subject = db.get<{ subject: string }>("SELECT subject FROM build_records WHERE id = ?", record.id)!.subject;
  return db
    .all<{ id: number; version: number; created_at: string; model: string | null; how: string; from_record_id: number | null }>(
      "SELECT id, version, created_at, model, how, from_record_id FROM build_records WHERE kind = ? AND subject = ? ORDER BY version DESC",
      record.kind,
      subject,
    )
    .map((r) => ({ id: r.id, version: r.version, createdAt: r.created_at, model: r.model, how: r.how, fromVersion: versionOfRecord(db, r.from_record_id) }));
}

/** The version a record is, by its id; null when none is named or it isn't kept any more. */
function versionOfRecord(db: Db, id: number | null): number | null {
  if (id === null) return null;
  return db.get<{ version: number }>("SELECT version FROM build_records WHERE id = ?", id)?.version ?? null;
}

/** One version of the same subject as `record`, by its number; null when it isn't kept. */
export function versionOf(db: Db, record: BuildRecord, version: number): BuildRecord | null {
  const row = db.get<RecordRow>(
    "SELECT * FROM build_records WHERE kind = ? AND subject = (SELECT subject FROM build_records WHERE id = ?) AND version = ?",
    record.kind,
    record.id,
    version,
  );
  return row ? readRecord(db, row) : null;
}

function readRecord(db: Db, row: RecordRow): BuildRecord {
  const read = (t: StoredText): string => {
    if ("text" in t) return t.text;
    return db.get<{ text: string }>("SELECT text FROM prompt_texts WHERE hash = ?", t.hash)?.text ?? "";
  };
  const steps = (JSON.parse(row.steps) as StoredStep[]).map((s): BuildStep => {
    if (s.kind === "code") return s;
    return { ...s, system: read(s.system), messages: s.messages.map((m) => ({ role: m.role, text: m.parts.map(read).join("") })), reply: read(s.reply) };
  });
  return {
    id: row.id,
    kind: row.kind,
    goalId: row.goal_id,
    sessionId: row.session_id,
    planId: row.plan_id,
    version: row.version,
    how: row.how,
    fromVersion: versionOfRecord(db, row.from_record_id),
    model: row.model,
    createdAt: row.created_at,
    steps,
  };
}

/** Who a record is the learner's and what it is about (PX3): to check a prompt asked for is one of theirs, on the same thing. */
export interface RecordOwner {
  id: number;
  kind: RecordKind;
  subject: string;
  learnerId: string | null;
  version: number;
}

/** A record's owner and subject, by its id; null when it isn't kept. */
export function recordOwner(db: Db, id: number): RecordOwner | null {
  const row = db.get<{ id: number; kind: RecordKind; subject: string; learner_id: string | null; version: number }>(
    "SELECT id, kind, subject, learner_id, version FROM build_records WHERE id = ?",
    id,
  );
  if (!row) return null;
  return { id: row.id, kind: row.kind, subject: row.subject, learnerId: row.learner_id, version: row.version };
}

/** A record by its id, with its steps read back; null when it isn't kept. */
export function recordById(db: Db, id: number): BuildRecord | null {
  const row = db.get<RecordRow>("SELECT * FROM build_records WHERE id = ?", id);
  return row ? readRecord(db, row) : null;
}

/** The ledger's purpose of a kind's main step: the call that writes what is kept. */
/** (A lesson guided by its reading is written by its own call, GU1b.) */
const MAIN_PURPOSE: Partial<Record<RecordKind, readonly string[]>> = { lesson: ["lesson", "lesson_guided"], plan: ["plan"] };

function promptOfStep(step: ModelStep): { system: string; user: string; pdf: boolean; guided: boolean } {
  return { system: step.system, user: step.messages.map((m) => m.text).join("\n\n"), pdf: !!step.pdf, guided: step.purpose === "lesson_guided" };
}

/** The calls marked as a main step's first (PX4), in order. */
function markedSteps(record: BuildRecord): ModelStep[] {
  return record.steps.filter((s): s is ModelStep => s.kind === "model" && s.main === true);
}

/**
 * A record's main step's prompt (PX3), as it was sent; `pdf`: a PDF was sent with it; `guided`: it
 * asks for a guided lesson, whose answer has another form than a written one's. A lesson's or a roadmap's: its
 * first call for the kind's own purpose (the lesson's writer, the planner) that answered, else its first. Any other
 * kind's: the call marked as its main step's first (PX4). Null when it has none.
 */
export function mainPromptOf(record: BuildRecord): { system: string; user: string; pdf: boolean; guided: boolean } | null {
  const purpose = MAIN_PURPOSE[record.kind];
  if (!purpose) {
    const marked = markedSteps(record)[0];
    if (!marked) return null;
    return promptOfStep(marked);
  }
  const calls = record.steps.filter((s): s is ModelStep => s.kind === "model" && s.purpose != null && purpose.includes(s.purpose));
  const main = calls.find((s) => s.status === "ok") ?? calls[0];
  if (!main) return null;
  return promptOfStep(main);
}

/** A worksheet's or a check's main prompts (PX4): each concept's first problem writer's call, by the concept's id. */
export function mainPromptsByConcept(record: BuildRecord): Map<string, { system: string; user: string }> {
  const found = new Map<string, { system: string; user: string }>();
  for (const step of markedSteps(record)) {
    if (!step.concept || found.has(step.concept)) continue;
    const { system, user } = promptOfStep(step);
    found.set(step.concept, { system, user });
  }
  return found;
}

/** The column a record's lookup goes by: what it is about. */
export type RecordColumn = "subject" | "concept_id" | "goal_id" | "worksheet_id" | "assessment_id";

/**
 * The records a prompt may be taken from (PX4): of a kind, about one thing, and the learner's; with no learner, every
 * learner's (a syllabus).
 */
export interface RecordScope {
  kind: RecordKind;
  column: RecordColumn;
  value: string;
  learnerId: string | null;
}

function scopeWhere(scope: RecordScope): { sql: string; args: (string | null)[] } {
  const learner = scope.learnerId === null ? "learner_id IS NULL" : "learner_id = ?";
  const args: (string | null)[] = [scope.kind, scope.value];
  if (scope.learnerId !== null) args.push(scope.learnerId);
  return { sql: `kind = ? AND ${scope.column} = ? AND ${learner}`, args };
}

/** The latest record in a scope; null when none was kept. */
export function latestRecordIn(db: Db, scope: RecordScope): BuildRecord | null {
  const where = scopeWhere(scope);
  const row = db.get<RecordRow>(`SELECT * FROM build_records WHERE ${where.sql} ORDER BY id DESC LIMIT 1`, ...where.args);
  return row ? readRecord(db, row) : null;
}

/** A record by its id, if it is in the scope; null when it isn't (or isn't kept). */
export function recordIn(db: Db, scope: RecordScope, id: number): BuildRecord | null {
  const where = scopeWhere(scope);
  const row = db.get<RecordRow>(`SELECT * FROM build_records WHERE id = ? AND ${where.sql}`, id, ...where.args);
  return row ? readRecord(db, row) : null;
}
