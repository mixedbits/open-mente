// Study sessions (lessons), the ones set aside, and the tutor's messages in them.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { keepLessonSketches } from "../../draw/sketchbook.ts";
import { StateError } from "../errors.ts";
import type { SessionStatus, SessionRow } from "../store-types.ts";
import type { StoreContext } from "./context.ts";

export function createSession(ctx: StoreContext, goalId: string, inputsHash: string, blueprint: unknown, shelved = false): string {
  const id = randomUUID();
  ctx.db.run(
    "INSERT INTO sessions (id, goal_id, status, inputs_hash, blueprint, progress, created_at, shelved) VALUES (?, ?, 'preparing', ?, ?, '{}', ?, ?)",
    id,
    goalId,
    inputsHash,
    JSON.stringify(blueprint),
    ctx.iso(),
    shelved ? 1 : 0,
  );
  return id;
}

export function shelvedSession(ctx: StoreContext, goalId: string, conceptId: string, context: string | null): SessionRow | undefined {
  const r = ctx.db.get<{ id: string }>(
    `SELECT id FROM sessions WHERE goal_id = ? AND shelved = 1 AND status IN ('ready', 'active') AND json_extract(blueprint, '$.focus.conceptId') = ?
       AND (coalesce(json_extract(blueprint, '$.context'), '') = coalesce(?, '') OR (json_extract(blueprint, '$.queued') IS NULL AND ? IS NULL))
     ORDER BY status = 'active' DESC, created_at LIMIT 1`,
    goalId,
    conceptId,
    context,
    context,
  );
  return r ? ctx.store.session(r.id) : undefined;
}

export function rebuiltSession(ctx: StoreContext, goalId: string, conceptId: string, context: string | null): SessionRow | undefined {
  const r = ctx.db.get<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN lesson_queue q ON q.session_id = s.id
      WHERE q.rebuild = 1 AND q.state = 'ready' AND q.goal_id = ? AND q.concept_id = ? AND coalesce(q.context, '') = coalesce(?, '')
        AND s.shelved = 1 AND s.status = 'ready'`,
    goalId,
    conceptId,
    context,
  );
  return r ? ctx.store.session(r.id) : undefined;
}

export function parkSession(ctx: StoreContext, id: string): void {
  ctx.db.run("UPDATE sessions SET shelved = 1 WHERE id = ?", id);
}

export function discardParked(ctx: StoreContext, goalId: string, conceptId: string): number {
  return ctx.db.run(
    `UPDATE sessions SET status = 'discarded' WHERE id = (
       SELECT id FROM sessions WHERE goal_id = ? AND shelved = 1 AND status IN ('ready', 'active')
         AND json_extract(blueprint, '$.queued') IS NULL AND json_extract(blueprint, '$.focus.conceptId') = ?
       ORDER BY status = 'active' DESC, created_at LIMIT 1)`,
    goalId,
    conceptId,
  ).changes;
}

export function parkedLessons(ctx: StoreContext, goalId: string): SessionRow[] {
  return ctx.db
    .all<{ id: string }>(
      `SELECT id FROM sessions WHERE goal_id = ? AND shelved = 1 AND status IN ('ready', 'active') AND json_extract(blueprint, '$.queued') IS NULL
         AND json_extract(blueprint, '$.focus.conceptId') IS NOT NULL ORDER BY created_at`,
      goalId,
    )
    .map((r) => ctx.store.session(r.id));
}

export function unshelveSession(ctx: StoreContext, id: string, inputsHash: string): SessionRow {
  ctx.db.run("UPDATE sessions SET shelved = 0, inputs_hash = ?, blueprint = json_remove(blueprint, '$.queued') WHERE id = ?", inputsHash, id);
  return ctx.store.session(id);
}

export function markReplacement(ctx: StoreContext, id: string): void {
  ctx.db.run("UPDATE sessions SET blueprint = json_set(blueprint, '$.replaces', json('true')) WHERE id = ?", id);
}

export function updateSession(
  ctx: StoreContext,
  id: string,
  patch: Partial<{ status: SessionStatus; assets: unknown; progress: Record<string, unknown>; error: string | null; summary: unknown; preparedAt: boolean; startedAt: boolean; endedAt: boolean }>,
): SessionRow {
  const sets: string[] = [];
  const values: (string | null)[] = [];
  const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
  if (patch.status) (sets.push("status = ?"), values.push(patch.status));
  if ("assets" in patch) (sets.push("assets = ?"), values.push(json(patch.assets)));
  if (patch.progress) (sets.push("progress = ?"), values.push(json(patch.progress)));
  if ("error" in patch) (sets.push("error = ?"), values.push(patch.error ?? null));
  if ("summary" in patch) (sets.push("summary = ?"), values.push(json(patch.summary)));
  for (const [flag, col] of [["preparedAt", "prepared_at"], ["startedAt", "started_at"], ["endedAt", "ended_at"]] as const) {
    if (patch[flag]) (sets.push(`${col} = ?`), values.push(ctx.iso()));
  }
  if (sets.length) ctx.db.run(`UPDATE sessions SET ${sets.join(", ")} WHERE id = ?`, ...values, id);
  return ctx.store.session(id);
}

export function session(ctx: StoreContext, id: string): SessionRow {
  const r = ctx.db.get<Record<string, string | null>>("SELECT * FROM sessions WHERE id = ?", id);
  if (!r) throw new StateError("not_found", "Lesson not found.");
  const parse = (v: string | null) => (v ? JSON.parse(v) : null);
  return {
    id: r.id!,
    goalId: r.goal_id!,
    status: r.status as SessionStatus,
    inputsHash: r.inputs_hash!,
    blueprint: parse(r.blueprint!),
    assets: parse(r.assets ?? null),
    progress: parse(r.progress ?? null) ?? {},
    error: r.error ?? null,
    summary: parse(r.summary ?? null),
    createdAt: r.created_at!,
    preparedAt: r.prepared_at ?? null,
    startedAt: r.started_at ?? null,
    endedAt: r.ended_at ?? null,
  };
}

export function currentSession(ctx: StoreContext, goalId: string): SessionRow | undefined {
  const r = ctx.db.get<{ id: string }>(
    `SELECT id FROM sessions WHERE goal_id = ? AND shelved = 0 AND status IN ('active','ready','preparing','failed')
     ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'ready' THEN 1 WHEN 'preparing' THEN 2 ELSE 3 END, created_at DESC LIMIT 1`,
    goalId,
  );
  return r ? ctx.store.session(r.id) : undefined;
}

export function discardUnstartedSessions(ctx: StoreContext, goalId: string, exceptId?: string): number {
  return ctx.db.run(
    "UPDATE sessions SET status = 'discarded' WHERE goal_id = ? AND shelved = 0 AND status IN ('ready','preparing','failed') AND id != ?",
    goalId,
    exceptId ?? "",
  ).changes;
}

export function finishedLessons(ctx: StoreContext, goalId: string): { id: string; conceptId: string; title: string; endedAt: string | null }[] {
  return ctx.db.all<{ id: string; conceptId: string; title: string; endedAt: string | null }>(
    `SELECT id, json_extract(blueprint, '$.focus.conceptId') AS conceptId, json_extract(blueprint, '$.focus.title') AS title, ended_at AS endedAt
       FROM sessions
      WHERE goal_id = ? AND status = 'done' AND json_extract(blueprint, '$.focus.conceptId') IS NOT NULL AND json_extract(assets, '$.lesson') IS NOT NULL
      ORDER BY coalesce(ended_at, created_at) DESC, rowid DESC`,
    goalId,
  );
}

export function doneSessions(ctx: StoreContext, goalId: string): number {
  return ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE goal_id = ? AND status = 'done'", goalId)!.n;
}

/** Keeps a message of a lesson's conversation; a reply's sketches go in the goal's Sketchbook too (SK10). */
export function addTutorMessage(ctx: StoreContext, sessionId: string, role: "user" | "assistant", text: string): number {
  const at = ctx.iso();
  const { lastInsertRowid } = ctx.db.run("INSERT INTO tutor_messages (session_id, role, text, ts) VALUES (?, ?, ?, ?)", sessionId, role, text, at);
  if (role === "assistant") keepLessonSketches(ctx.store, sessionId, lastInsertRowid, at, text);
  return lastInsertRowid;
}

export function tutorMessages(ctx: StoreContext, sessionId: string): { id: number; role: "user" | "assistant"; text: string; ts: string }[] {
  return ctx.db.all("SELECT id, role, text, ts FROM tutor_messages WHERE session_id = ? ORDER BY id", sessionId);
}
