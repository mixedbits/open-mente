import { hasDrawing, read, still } from "@openmente/sketch";
import type { Store } from "../state/store.ts";
import { figureBlocksAt, figureName } from "./figure.ts";
import { sketchBlocksAt } from "./sketch.ts";

/**
 * The Sketchbook (SK8, SK10; D139): every sketch a tutor drew for a goal or research space, kept in a table of its own
 * when its reply is saved, so a conversation started over keeps them. Only a sketch with something to draw is kept.
 * A figure (FE4) is kept the same way, marked by its format: a `figure` block's spec, which FigureFactory draws.
 */

/** How a kept picture is written: a `sketch` block's lines, or a `figure` block's FigureScript or legacy JSON (FE4). */
export type SketchFormat = "sketch" | "figure";

/** Which tutor drew it. */
export type SketchKind = "space" | "goal" | "lesson";

/** Where a sketch was drawn: the space's or the goal's conversation (its reply), or the tutor in one of the goal's lessons. */
export type SketchFrom = { kind: "space"; messageId: number } | { kind: "goal"; messageId: number } | { kind: "lesson"; sessionId: string | null; title: string | null; messageId: number };

/** A sketch in the Sketchbook: its block's lines, its title or words, when, where, and whether where it was drawn is still there to go to. */
export interface SketchbookEntry {
  id: number;
  block: string;
  format: SketchFormat;
  name: string;
  at: string;
  from: SketchFrom;
  linked: boolean;
}

/** The newest this many are listed; the rest are counted. */
export const SKETCHBOOK_LIMIT = 200;

/** A saved reply that may have sketches in it. */
interface Reply {
  goalId: string;
  kind: SketchKind;
  messageId: number;
  at: string;
  sessionId?: string | null;
  lessonTitle?: string | null;
}

/** A picture in a reply: its block's text and how it is written. */
interface Kept {
  block: string;
  format: SketchFormat;
}

/** A reply's sketches and figures (FE4), as written, in the order they come in its text. */
function blocksIn(text: string): Kept[] {
  const sketches = sketchBlocksAt(text).map((s) => ({ ...s, format: "sketch" as const }));
  const figures = figureBlocksAt(text).map((f) => ({ ...f, format: "figure" as const }));
  return [...sketches, ...figures].sort((a, b) => a.at - b.at).map(({ block, format }) => ({ block, format }));
}

/** A picture's name, or null when it can't be drawn: a sketch's title, or its words, or "A sketch"; a figure's title. */
function nameOf({ block, format }: Kept): string | null {
  if (format === "figure") return figureName(block);
  const scene = read(block);
  if (!hasDrawing(scene)) return null;
  return scene.title?.trim() || still(scene).words || "A sketch";
}

/** Keeps a reply's sketches and figures that can be drawn; one kept already (the same reply) isn't kept twice. */
function keep(store: Store, reply: Reply, blocks: Kept[]): void {
  blocks.forEach((written, n) => {
    const block = written.block.trim();
    const name = nameOf({ block, format: written.format });
    if (name === null) return;
    store.db.run(
      "INSERT OR IGNORE INTO sketches (goal_id, kind, message_id, message_at, n, session_id, lesson_title, name, block, format) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      reply.goalId,
      reply.kind,
      reply.messageId,
      reply.at,
      n,
      reply.sessionId ?? null,
      reply.lessonTitle ?? null,
      name,
      block,
      written.format,
    );
  });
}

/** The research tutor's reply drew a sketch (kept in its data as the block's lines) or a figure (its spec, FE4). */
export function keepSpaceSketch(store: Store, goalId: string, messageId: number, at: string, sketch: string | undefined, figure?: string): void {
  const blocks: Kept[] = [];
  if (sketch) blocks.push({ block: sketch, format: "sketch" });
  if (figure) blocks.push({ block: figure, format: "figure" });
  if (blocks.length) keep(store, { goalId, kind: "space", messageId, at }, blocks);
}

/** The goal tutor's reply: the sketch blocks in its text. */
export function keepGoalSketches(store: Store, goalId: string, messageId: number, at: string, text: string): void {
  keep(store, { goalId, kind: "goal", messageId, at }, blocksIn(text));
}

/** A lesson tutor's reply: the sketch blocks in its text, with the lesson's goal and concept. */
export function keepLessonSketches(store: Store, sessionId: string, messageId: number, at: string, text: string): void {
  const blocks = blocksIn(text);
  if (blocks.length === 0) return;
  const session = store.db.get<{ goal_id: string; title: string | null }>("SELECT goal_id, json_extract(blueprint, '$.focus.title') AS title FROM sessions WHERE id = ?", sessionId);
  if (!session) return;
  keep(store, { goalId: session.goal_id, kind: "lesson", messageId, at, sessionId, lessonTitle: session.title }, blocks);
}

/**
 * A goal's replies saved before the Sketchbook kept its own (SK8 read them from the conversations): copied in once,
 * before it is first read or changed. A lesson thrown away keeps its sketches too, as one thrown away later does
 * (SK11): the Sketchbook is a collection.
 */
function copyEarlierReplies(store: Store, goalId: string): void {
  const kept = store.db.get<{ sketches_kept: number }>("SELECT sketches_kept FROM goals WHERE id = ?", goalId);
  if (!kept || kept.sketches_kept) return;
  store.db.tx(() => {
    const space = store.db.all<{ id: number; data: string; created_at: string }>("SELECT id, data, created_at FROM space_messages WHERE goal_id = ? AND role = 'tutor' AND (data LIKE '%\"sketch\"%' OR data LIKE '%\"figure\"%')", goalId);
    for (const r of space) {
      const { sketch, figure } = JSON.parse(r.data) as { sketch?: unknown; figure?: unknown };
      keepSpaceSketch(store, goalId, r.id, r.created_at, typeof sketch === "string" ? sketch : undefined, typeof figure === "string" ? figure : undefined);
    }
    const goal = store.db.all<{ id: number; text: string; created_at: string }>("SELECT id, text, created_at FROM goal_messages WHERE goal_id = ? AND role = 'tutor' AND (text LIKE '%```sketch%' OR text LIKE '%```figure%')", goalId);
    for (const r of goal) keepGoalSketches(store, goalId, r.id, r.created_at, r.text);
    const lessons = store.db.all<{ id: number; session_id: string; ts: string; text: string }>(
      "SELECT m.id, m.session_id, m.ts, m.text FROM tutor_messages m JOIN sessions s ON s.id = m.session_id WHERE s.goal_id = ? AND m.role = 'assistant' AND (m.text LIKE '%```sketch%' OR m.text LIKE '%```figure%')",
      goalId,
    );
    for (const r of lessons) keepLessonSketches(store, r.session_id, r.id, r.ts, r.text);
    store.db.run("UPDATE goals SET sketches_kept = 1 WHERE id = ?", goalId);
  });
}

interface Row {
  id: number;
  kind: SketchKind;
  message_id: number;
  message_at: string;
  session_id: string | null;
  lesson_title: string | null;
  name: string;
  block: string;
  format: SketchFormat;
  linked: number;
}

/** Whether where it was drawn is still there: the same reply in its conversation, or a finished lesson. */
const LINKED = `CASE k.kind
  WHEN 'space' THEN EXISTS (SELECT 1 FROM space_messages m WHERE m.id = k.message_id AND m.created_at = k.message_at AND m.archived_at IS NULL)
  WHEN 'goal' THEN EXISTS (SELECT 1 FROM goal_messages m WHERE m.id = k.message_id AND m.created_at = k.message_at AND m.archived_at IS NULL)
  ELSE EXISTS (SELECT 1 FROM sessions s WHERE s.id = k.session_id AND s.status = 'done') END`;

function fromOf(r: Row): SketchFrom {
  if (r.kind === "lesson") return { kind: "lesson", sessionId: r.session_id, title: r.lesson_title, messageId: r.message_id };
  return { kind: r.kind, messageId: r.message_id };
}

/** In one lesson's own Sketchbook (SK13), where a sketch is linked to its reply in that lesson's conversation, while it is there. */
const LINKED_IN_LESSON = "EXISTS (SELECT 1 FROM tutor_messages m WHERE m.id = k.message_id AND m.ts = k.message_at AND m.session_id = k.session_id)";

/**
 * A goal's or research space's sketches, newest reply first and a reply's in its order: the newest 200, and how many
 * older ones there are. With `sessionId`, only those its tutor drew in that lesson (SK13).
 */
export function sketchbookOf(store: Store, goalId: string, sessionId: string | null = null): { sketches: SketchbookEntry[]; older: number } {
  copyEarlierReplies(store, goalId);
  const inLesson = sessionId !== null;
  const where = inLesson ? "k.goal_id = ? AND k.kind = 'lesson' AND k.session_id = ?" : "k.goal_id = ?";
  const params = inLesson ? [goalId, sessionId] : [goalId];
  const linked = inLesson ? LINKED_IN_LESSON : LINKED;
  const rows = store.db.all<Row>(
    `SELECT k.id, k.kind, k.message_id, k.message_at, k.session_id, k.lesson_title, k.name, k.block, k.format, ${linked} AS linked
       FROM sketches k WHERE ${where} ORDER BY k.message_at DESC, k.kind, k.message_id DESC, k.n LIMIT ?`,
    ...params,
    SKETCHBOOK_LIMIT,
  );
  const total = store.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM sketches k WHERE ${where}`, ...params)!.n;
  const sketches = rows.map((r) => ({ id: r.id, block: r.block, format: r.format, name: r.name, at: r.message_at, from: fromOf(r), linked: r.linked === 1 }));
  return { sketches, older: total - sketches.length };
}

/** Takes a sketch out of a goal's Sketchbook; its reply, if still there, keeps it. False when there is no such sketch. */
export function removeSketch(store: Store, goalId: string, id: number): boolean {
  // Copied in first, so copying in later can't bring it back.
  copyEarlierReplies(store, goalId);
  return store.db.run("DELETE FROM sketches WHERE id = ? AND goal_id = ?", id, goalId).changes > 0;
}
