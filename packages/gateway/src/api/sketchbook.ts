import type { IncomingMessage, ServerResponse } from "node:http";
import { hasDrawing, read } from "@openmente/sketch";
import { sketchBlocks } from "../draw/sketch.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, sendJson } from "./http.ts";

/** Where a sketch was drawn: the space's tutor, the goal's tutor, or the tutor in one of its lessons. */
export type SketchFrom = { kind: "space" } | { kind: "goal" } | { kind: "lesson"; sessionId: string; title: string | null; done: boolean };

/** A sketch the tutor drew (SK8): its block's lines, its title if it has one, when, and where. */
export interface SketchbookEntry {
  block: string;
  title: string | null;
  at: string;
  from: SketchFrom;
}

/** A saved reply with the sketch blocks in it, and where it was. */
interface Reply {
  blocks: string[];
  at: string;
  from: SketchFrom;
}

/** The space tutor's replies that drew a sketch: it is kept in the reply's data, as the block's lines. */
function spaceReplies(store: Store, goalId: string): Reply[] {
  const rows = store.db.all<{ data: string; created_at: string }>("SELECT data, created_at FROM space_messages WHERE goal_id = ? AND role = 'tutor' AND data LIKE '%\"sketch\"%' ORDER BY id", goalId);
  return rows.map((r) => {
    const sketch = (JSON.parse(r.data) as { sketch?: unknown }).sketch;
    const blocks = typeof sketch === "string" ? [sketch] : [];
    return { blocks, at: r.created_at, from: { kind: "space" } };
  });
}

/** The goal tutor's replies with a sketch block in their text. */
function goalReplies(store: Store, goalId: string): Reply[] {
  const rows = store.db.all<{ text: string; created_at: string }>("SELECT text, created_at FROM goal_messages WHERE goal_id = ? AND role = 'tutor' AND text LIKE '%```sketch%' ORDER BY id", goalId);
  return rows.map((r) => ({ blocks: sketchBlocks(r.text), at: r.created_at, from: { kind: "goal" } }));
}

/** The replies of the tutor in the goal's lessons with a sketch block in their text, with the lesson's concept. A lesson thrown away isn't one. */
function lessonReplies(store: Store, goalId: string): Reply[] {
  const rows = store.db.all<{ text: string; ts: string; session_id: string; title: string | null; status: string }>(
    `SELECT m.text, m.ts, m.session_id, json_extract(s.blueprint, '$.focus.title') AS title, s.status
       FROM tutor_messages m JOIN sessions s ON s.id = m.session_id
      WHERE s.goal_id = ? AND s.status != 'discarded' AND m.role = 'assistant' AND m.text LIKE '%\`\`\`sketch%'
      ORDER BY m.id`,
    goalId,
  );
  return rows.map((r) => ({ blocks: sketchBlocks(r.text), at: r.ts, from: { kind: "lesson", sessionId: r.session_id, title: r.title, done: r.status === "done" } }));
}

/** A block as an entry, or null when nothing in it could be drawn. Read by the sketch package; nothing in it is run. */
function entryOf(written: string, reply: Reply): SketchbookEntry | null {
  const block = written.trim();
  const scene = read(block);
  if (!hasDrawing(scene)) return null;
  return { block, title: scene.title ?? null, at: reply.at, from: reply.from };
}

/** Newest first; sketches of one reply keep their order. */
function newestFirst(a: SketchbookEntry, b: SketchbookEntry): number {
  return b.at.localeCompare(a.at);
}

/** Every sketch the tutors drew for a goal or research space, newest first; one that couldn't be drawn is left out. */
export function sketchbookOf(store: Store, goalId: string): SketchbookEntry[] {
  const replies = [...spaceReplies(store, goalId), ...goalReplies(store, goalId), ...lessonReplies(store, goalId)];
  const entries: SketchbookEntry[] = [];
  for (const reply of replies) {
    for (const block of reply.blocks) {
      const entry = entryOf(block, reply);
      if (entry) entries.push(entry);
    }
  }
  return entries.sort(newestFirst);
}

/** `GET /api/goals/:id/sketches`: the sketches the tutors drew for a goal or a research space (SK8). No model, nothing stored. */
export async function handleSketchbook(deps: { store?: Store }, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const match = /^\/api\/goals\/([A-Za-z0-9-]+)\/sketches$/.exec(path);
  if (!match || (req.method ?? "GET") !== "GET") return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "The sketchbook isn't available.");
  try {
    const goal = store.getGoal(match[1]!);
    sendJson(res, 200, { sketches: sketchbookOf(store, goal.id) });
  } catch (err) {
    if (err instanceof StateError && err.code === "not_found") throw new HttpError(404, "not_found", err.message);
    throw err;
  }
  return true;
}
