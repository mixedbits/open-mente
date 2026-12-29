// The lesson queue (QU1).
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import type { QueueState, QueueRow } from "../store-types.ts";
import type { ChosenPrompt } from "../../models/chosen-prompt.ts";
import type { StoreContext } from "./context.ts";
import { toQueueRow, type QueueDbRow } from "./rows.ts";

export function lessonQueue(ctx: StoreContext): QueueRow[] {
  return ctx.db
    .all<QueueDbRow>(
      `SELECT q.*, g.slug, g.statement, g.learner_id, l.name AS learner_name, c.title, m.title AS milestone_title
         FROM lesson_queue q JOIN goals g ON g.id = q.goal_id LEFT JOIN concepts c ON c.id = q.concept_id
         LEFT JOIN milestones m ON q.kind = 'checkpoint' AND m.id = q.context
         LEFT JOIN learners l ON l.id = g.learner_id
        ORDER BY q.position, q.created_at`,
    )
    .map(toQueueRow);
}

export function queueItemExists(ctx: StoreContext, id: string): boolean {
  return !!ctx.db.get("SELECT 1 FROM lesson_queue WHERE id = ?", id);
}

export function queueItem(ctx: StoreContext, id: string): QueueRow {
  const row = ctx.store.lessonQueue().find((q) => q.id === id);
  if (!row) throw new StateError("not_found", "That lesson isn't in the queue.");
  return row;
}

/** The place of an item that goes ahead of everything waiting. */
function positionAheadOfWaiting(ctx: StoreContext): number {
  const firstWaiting = ctx.db.get<{ p: number | null }>("SELECT MIN(position) AS p FROM lesson_queue WHERE state = 'waiting'")!.p;
  const last = ctx.db.get<{ p: number | null }>("SELECT MAX(position) AS p FROM lesson_queue")!.p ?? 0;
  if (firstWaiting === null) return last + 1;
  return firstWaiting - 1;
}

/** The place of an item that goes after everything in the queue. */
function positionAtTheEnd(ctx: StoreContext): number {
  const last = ctx.db.get<{ p: number | null }>("SELECT MAX(position) AS p FROM lesson_queue")!.p ?? 0;
  return last + 1;
}

export function enqueueLesson(ctx: StoreContext, goalId: string, conceptId: string, context: string | null, atFront: boolean, rebuild: boolean, opts: { auto?: boolean; aheadRebuilt?: boolean; explicit?: boolean } = {}): QueueRow {
  const id = randomUUID();
  // A learner's lesson goes after other learner lessons, ahead of planner items (BA1); a planner item goes at the end.
  let position: number;
  if (atFront) position = positionAheadOfWaiting(ctx);
  else if (opts.auto) position = positionAtTheEnd(ctx);
  else {
    const firstAuto = ctx.db.get<{ p: number | null }>("SELECT MIN(position) AS p FROM lesson_queue WHERE state = 'waiting' AND auto = 1")!.p;
    if (firstAuto === null) position = positionAtTheEnd(ctx);
    else {
      ctx.db.run("UPDATE lesson_queue SET position = position + 1 WHERE position >= ?", firstAuto);
      position = firstAuto;
    }
  }
  ctx.db.run(
    "INSERT INTO lesson_queue (id, goal_id, concept_id, context, position, state, created_at, rebuild, auto, ahead_rebuilt, explicit) VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?, ?)",
    id,
    goalId,
    conceptId,
    context,
    position,
    ctx.iso(),
    rebuild ? 1 : 0,
    opts.auto ? 1 : 0,
    opts.aheadRebuilt ? 1 : 0,
    opts.explicit ? 1 : 0,
  );
  orderWaitingManualFirst(ctx);
  return ctx.store.queueItem(id);
}

export function enqueuePractice(ctx: StoreContext, goalId: string, conceptId: string, sessionId: string): QueueRow {
  const id = randomUUID();
  ctx.db.run(
    "INSERT INTO lesson_queue (id, kind, goal_id, concept_id, position, state, session_id, created_at) VALUES (?, 'practice', ?, ?, ?, 'waiting', ?, ?)",
    id,
    goalId,
    conceptId,
    positionAheadOfWaiting(ctx),
    sessionId,
    ctx.iso(),
  );
  return ctx.store.queueItem(id);
}

export function enqueueRewrite(ctx: StoreContext, goalId: string, conceptId: string, sessionId: string, mode: string): QueueRow {
  const id = randomUUID();
  ctx.db.run(
    "INSERT INTO lesson_queue (id, kind, goal_id, concept_id, context, position, state, session_id, created_at) VALUES (?, 'rewrite', ?, ?, ?, ?, 'waiting', ?, ?)",
    id,
    goalId,
    conceptId,
    mode,
    positionAheadOfWaiting(ctx),
    sessionId,
    ctx.iso(),
  );
  return ctx.store.queueItem(id);
}

export function enqueuePlan(ctx: StoreContext, goalId: string, feedback: string | null): QueueRow {
  const id = randomUUID();
  ctx.db.run(
    "INSERT INTO lesson_queue (id, kind, goal_id, context, position, state, created_at) VALUES (?, 'plan', ?, ?, ?, 'waiting', ?)",
    id,
    goalId,
    feedback,
    positionAheadOfWaiting(ctx),
    ctx.iso(),
  );
  return ctx.store.queueItem(id);
}

export function enqueueCheckpoint(ctx: StoreContext, goalId: string, milestoneId: string | null): QueueRow {
  const id = randomUUID();
  ctx.db.run(
    "INSERT INTO lesson_queue (id, kind, goal_id, context, position, state, created_at) VALUES (?, 'checkpoint', ?, ?, ?, 'waiting', ?)",
    id,
    goalId,
    milestoneId,
    positionAheadOfWaiting(ctx),
    ctx.iso(),
  );
  return ctx.store.queueItem(id);
}

export function enqueueWorksheet(ctx: StoreContext, goalId: string, request: string): QueueRow {
  const id = randomUUID();
  ctx.db.run(
    "INSERT INTO lesson_queue (id, kind, goal_id, context, position, state, created_at) VALUES (?, 'worksheet', ?, ?, ?, 'waiting', ?)",
    id,
    goalId,
    request,
    positionAheadOfWaiting(ctx),
    ctx.iso(),
  );
  return ctx.store.queueItem(id);
}

export function updateQueueItem(ctx: StoreContext, id: string, patch: Partial<{ state: QueueState; stage: string | null; message: string | null; sessionId: string | null; assessmentId: string | null; worksheetId: string | null; startedAt: string | null; endedAt: string | null }>): void {
  const sets: string[] = [];
  const values: (string | null)[] = [];
  if (patch.state) (sets.push("state = ?"), values.push(patch.state));
  if ("stage" in patch) (sets.push("stage = ?"), values.push(patch.stage ?? null));
  if ("message" in patch) (sets.push("message = ?"), values.push(patch.message ?? null));
  if ("sessionId" in patch) (sets.push("session_id = ?"), values.push(patch.sessionId ?? null));
  if ("assessmentId" in patch) (sets.push("assessment_id = ?"), values.push(patch.assessmentId ?? null));
  if ("worksheetId" in patch) (sets.push("worksheet_id = ?"), values.push(patch.worksheetId ?? null));
  if ("startedAt" in patch) (sets.push("started_at = ?"), values.push(patch.startedAt ?? null));
  if ("endedAt" in patch) (sets.push("ended_at = ?"), values.push(patch.endedAt ?? null));
  if (sets.length) ctx.db.run(`UPDATE lesson_queue SET ${sets.join(", ")} WHERE id = ?`, ...values, id);
}

export function markRebuild(ctx: StoreContext, id: string): void {
  ctx.db.run("UPDATE lesson_queue SET rebuild = 1 WHERE id = ?", id);
}

export function setQueueItemFocus(ctx: StoreContext, id: string, context: string | null): void {
  ctx.db.run("UPDATE lesson_queue SET context = ? WHERE id = ?", context, id);
}

export function setQueueItemPrompt(ctx: StoreContext, id: string, prompt: ChosenPrompt | null): void {
  ctx.db.run("UPDATE lesson_queue SET prompt = ? WHERE id = ?", prompt ? JSON.stringify(prompt) : null, id);
}

export function setQueueItemAuto(ctx: StoreContext, id: string, auto: boolean): void {
  ctx.db.run("UPDATE lesson_queue SET auto = ? WHERE id = ?", auto ? 1 : 0, id);
  orderWaitingManualFirst(ctx);
}

export function setQueueItemExplicit(ctx: StoreContext, id: string, explicit: boolean): void {
  ctx.db.run("UPDATE lesson_queue SET explicit = ? WHERE id = ?", explicit ? 1 : 0, id);
}

/** Keep every waiting lesson the learner asked for ahead of the planner's waiting lessons, each group in its order. */
export function orderWaitingManualFirst(ctx: StoreContext): void {
  const waiting = ctx.db.all<{ id: string; auto: number }>(
    "SELECT id, auto FROM lesson_queue WHERE state = 'waiting' ORDER BY position, created_at, rowid",
  );
  const ordered = [...waiting.filter((w) => w.auto === 0), ...waiting.filter((w) => w.auto === 1)];
  ordered.forEach((row, i) => ctx.db.run("UPDATE lesson_queue SET position = ? WHERE id = ?", i + 1, row.id));
}

export function bumpQueueAttempts(ctx: StoreContext, id: string): void {
  ctx.db.run("UPDATE lesson_queue SET attempts = attempts + 1 WHERE id = ?", id);
}

export function setQueueItemAgainOf(ctx: StoreContext, id: string, againOf: string): void {
  ctx.db.run("UPDATE lesson_queue SET again_of = ? WHERE id = ?", againOf, id);
}

export function queueItemPrompt(ctx: StoreContext, id: string): ChosenPrompt | null {
  const row = ctx.db.get<{ prompt: string | null }>("SELECT prompt FROM lesson_queue WHERE id = ?", id);
  if (!row?.prompt) return null;
  return JSON.parse(row.prompt) as ChosenPrompt;
}

export function dequeueLesson(ctx: StoreContext, id: string): void {
  const row = ctx.db.get<{ session_id: string | null; rebuild: number }>("SELECT session_id, rebuild FROM lesson_queue WHERE id = ? AND kind = 'lesson'", id);
  // (A lesson built again stays in the queue after it is opened, until it is started, QL1: it goes with its item too.)
  if (row?.session_id) ctx.db.run("UPDATE sessions SET status = 'discarded' WHERE id = ? AND (shelved = 1 OR ? = 1) AND status IN ('ready','preparing','failed')", row.session_id, row.rebuild);
  ctx.db.run("DELETE FROM lesson_queue WHERE id = ?", id);
}

/**
 * Move a waiting item sooner (-1) or later (1): it changes places with the nearest waiting item on that side. What
 * is being built, is ready or has failed isn't waiting for a turn, so it is passed over; with no waiting item on
 * that side, nothing moves.
 */
export function moveQueueItem(ctx: StoreContext, id: string, by: -1 | 1): void {
  const rows = ctx.store.lessonQueue();
  const at = rows.findIndex((r) => r.id === id);
  if (at < 0 || rows[at]!.state !== "waiting") return;
  let to = at + by;
  while (rows[to] && rows[to]!.state !== "waiting") to += by;
  const other = rows[to];
  if (!other) return;
  rows[to] = rows[at]!;
  rows[at] = other;
  // Every item is given its place anew: two that shared one (an item put ahead of the waiting ones can land on the
  // place of the item before it) are told apart from here on.
  rows.forEach((row, k) => ctx.db.run("UPDATE lesson_queue SET position = ? WHERE id = ?", k + 1, row.id));
}

export function queueItemToFront(ctx: StoreContext, id: string): void {
  const firstOther = ctx.db.get<{ p: number | null }>("SELECT MIN(position) AS p FROM lesson_queue WHERE state = 'waiting' AND id != ?", id)!.p;
  // Nothing else is waiting: it is next where it is.
  if (firstOther === null) return;
  ctx.db.run("UPDATE lesson_queue SET position = ? WHERE id = ?", firstOther - 1, id);
}

export function tidyLessonQueue(ctx: StoreContext, restarting = false): void {
  // A queued lesson made unneeded by a lesson on the same concept started after it was built (studied another
  // way): thrown away, and out of the queue. Not one built again (QL1): it was asked for in place of that lesson,
  // which may be gone on with until this one is opened.
  const superseded = `SELECT q.id FROM lesson_queue q JOIN sessions s ON s.id = q.session_id
     WHERE q.kind = 'lesson' AND q.state = 'ready' AND q.rebuild = 0 AND s.shelved = 1 AND EXISTS (
       SELECT 1 FROM sessions o WHERE o.goal_id = q.goal_id AND o.id != q.session_id AND o.started_at IS NOT NULL
         AND json_extract(o.blueprint, '$.focus.conceptId') = q.concept_id AND o.started_at > q.created_at
         AND coalesce(json_extract(o.blueprint, '$.context'), '') = coalesce(q.context, ''))`;
  ctx.db.run(`UPDATE sessions SET status = 'discarded' WHERE id IN (SELECT session_id FROM lesson_queue WHERE id IN (${superseded}))`);
  ctx.db.run(`DELETE FROM lesson_queue WHERE id IN (${superseded})`);
  // A lesson that was started (or is gone) leaves the queue. One built again (QL1) stays through being opened, until
  // it is started: taken out before that, it is thrown away and the lesson it was to replace is the one there is.
  ctx.db.run(
    `DELETE FROM lesson_queue WHERE kind = 'lesson' AND state = 'ready'
       AND (session_id IS NULL OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = lesson_queue.session_id AND s.status = 'ready'
         AND (s.shelved = 1 OR lesson_queue.rebuild = 1)))`,
  );
  // Practice (PQ1) belongs to a lesson under way: once that lesson is finished or thrown away, it leaves the queue.
  ctx.db.run(
    `DELETE FROM lesson_queue WHERE kind = 'practice'
       AND (session_id IS NULL OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = lesson_queue.session_id AND s.status = 'active'))`,
  );
  // A lesson written the other way (FX6) is wanted while its lesson can still be taught so (nothing of its check
  // answered); written, until it is gone to (it is then the lesson, and no longer the one kept beside it).
  // (Not one being written: the queue lets go of it when its call has ended, or been stopped.)
  ctx.db.run(
    `DELETE FROM lesson_queue WHERE kind = 'rewrite'
       AND state != 'building' AND (session_id IS NULL OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = lesson_queue.session_id AND s.status IN ('ready','active')
         AND coalesce(json_array_length(s.progress, '$.checks'), 0) = 0 AND coalesce(json_array_length(s.progress, '$.teach'), 0) = 0
         AND (lesson_queue.state != 'ready' OR json_extract(s.assets, '$.otherLesson.mode') = lesson_queue.context)))`,
  );
  // A roadmap (QP1) is built for a goal that has none: once the goal has one (a draft was approved), its item leaves
  // the queue. One that is ready says a draft waits to be looked at: it leaves when that draft is gone (rejected).
  ctx.db.run("DELETE FROM lesson_queue WHERE kind = 'plan' AND EXISTS (SELECT 1 FROM concepts c WHERE c.goal_id = lesson_queue.goal_id)");
  ctx.db.run(
    `DELETE FROM lesson_queue WHERE kind = 'plan' AND state = 'ready'
       AND NOT EXISTS (SELECT 1 FROM plans p WHERE p.goal_id = lesson_queue.goal_id AND p.status = 'draft')`,
  );
  // A checkpoint (CQ1) is ready while the checkpoint it made waits to be taken; once that is finished or left, its
  // item leaves the queue.
  ctx.db.run(
    `DELETE FROM lesson_queue WHERE kind = 'checkpoint' AND state = 'ready'
       AND (assessment_id IS NULL OR NOT EXISTS (SELECT 1 FROM assessments a WHERE a.id = lesson_queue.assessment_id AND a.status = 'open'))`,
  );
  // A check not yet made (CQ1, PQ2) whose goal lost its roadmap (reopened or rebuilt), or whose milestone is gone,
  // has nothing left to be made for: it leaves the queue rather than fail later, or be made for another roadmap.
  ctx.db.run(
    `DELETE FROM lesson_queue WHERE kind = 'checkpoint' AND state IN ('waiting', 'failed')
       AND (NOT EXISTS (SELECT 1 FROM concepts c WHERE c.goal_id = lesson_queue.goal_id)
         OR (context IS NOT NULL AND NOT EXISTS (SELECT 1 FROM milestones m WHERE m.id = lesson_queue.context)))`,
  );
  // A worksheet (WQ1) is ready while the worksheet it made is there to open; deleted, its item leaves the queue. One not
  // yet made whose goal lost its roadmap, or one of whose concepts is gone, has nothing to be made from.
  ctx.db.run(
    `DELETE FROM lesson_queue WHERE kind = 'worksheet' AND state = 'ready'
       AND (worksheet_id IS NULL OR NOT EXISTS (SELECT 1 FROM worksheets w WHERE w.id = lesson_queue.worksheet_id))`,
  );
  ctx.db.run(
    `DELETE FROM lesson_queue WHERE kind = 'worksheet' AND state IN ('waiting', 'failed')
       AND (NOT EXISTS (SELECT 1 FROM concepts c WHERE c.goal_id = lesson_queue.goal_id)
         OR EXISTS (SELECT 1 FROM json_each(lesson_queue.context, '$.conceptIds') j
           WHERE NOT EXISTS (SELECT 1 FROM concepts c WHERE c.id = j.value AND c.goal_id = lesson_queue.goal_id)))`,
  );
  if (restarting) ctx.db.run("UPDATE lesson_queue SET state = 'waiting', stage = NULL, started_at = NULL, ended_at = NULL WHERE state = 'building'");
  // A queued lesson whose place in the queue is gone (its concept was removed with a roadmap change, say), or one
  // left half-built when the app stopped: thrown away.
  ctx.db.run(
    `UPDATE sessions SET status = 'discarded' WHERE shelved = 1 AND (status = 'ready' ${restarting ? "OR status = 'preparing'" : ""})
       AND json_extract(blueprint, '$.queued') IS NOT NULL AND id NOT IN (SELECT session_id FROM lesson_queue WHERE session_id IS NOT NULL)`,
  );
  // A lesson set aside (PK1) whose concept is gone (the roadmap was changed): nothing leads back to it.
  ctx.db.run(
    `UPDATE sessions SET status = 'discarded' WHERE shelved = 1 AND status IN ('ready', 'active') AND json_extract(blueprint, '$.queued') IS NULL
       AND NOT EXISTS (SELECT 1 FROM concepts c WHERE c.id = json_extract(sessions.blueprint, '$.focus.conceptId'))`,
  );
}
