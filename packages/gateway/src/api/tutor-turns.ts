import type { ServerResponse } from "node:http";
import { z } from "zod";
import { CancelledError } from "../models/runtime.ts";
import type { Store } from "../state/store.ts";
import { withUsage } from "../usage/scope.ts";

/**
 * A tutor's turns as jobs of the gateway (JB1, D145): a question to the research or the lesson tutor, and the change to
 * the copy or the lesson it makes, run to the end whether or not the page that asked is still there. Leaving the page,
 * closing the drawer or a dropped connection stops nothing; only Stop (`stop`) does. One turn runs at a time in a
 * conversation: one asked meanwhile waits for it, and then reads the copy or the lesson as that turn left it. A page
 * that comes back follows the turn under way (its events so far, then the rest) or reads how the last one failed.
 * A turn the gateway was closed during is marked failed when it starts again (`recoverInterruptedTurns`).
 */

/** One event of a turn, as its stream sends it ("sentence", "delta", "changing", "done", …). */
export interface TurnEvent {
  event: string;
  data: unknown;
}
export type TurnListener = (e: TurnEvent) => void;

export type TurnKind = "reply" | "change";

/** What a turn is for, as kept with it. */
export interface TurnInfo {
  goalId: string;
  kind: TurnKind;
  /** The question as the conversation shows it, or the change asked for. */
  asked: string;
  /** The passage asked about, if any, and the copy it is from (a research space's). */
  quote: string | null;
  sourceId: number | null;
  /** A change a reply offered: that reply. */
  messageId: number | null;
  /** The page's own name for the turn, sent with it: Stop names it before the page knows its id. */
  key: string | null;
}

/** What a page is told of a conversation's turn: the one under way, or the last one, when it failed. */
export interface TurnView {
  id: number;
  state: "queued" | "running" | "failed";
  kind: TurnKind;
  asked: string;
  quote: string | null;
  sourceId: number | null;
  messageId: number | null;
  /** Its change is being made. */
  changing: boolean;
  error: string | null;
  /** What it spent, from the usage ledger: dollars (null when no call was priced) and tokens. */
  spent: { costUsd: number | null; tokens: number; calls: number };
}

/** What a turn's work is given: its signal (Stop), a way to send an event, and a way to say its change is being made. */
export interface TurnRun {
  id: number;
  signal: AbortSignal;
  emit: (event: string, data: unknown) => void;
  /** The change is being made: kept with the turn, and sent as "changing". */
  changing: () => void;
}

interface Running {
  id: number;
  conversation: string;
  key: string | null;
  abort: AbortController;
  events: TurnEvent[];
  listeners: Set<TurnListener>;
  /** Resolves with the turn's last event (done, error or stopped) once it has ended. */
  ended: Promise<TurnEvent>;
}

/** What a page that comes back is told when the gateway was closed during a turn. */
export const INTERRUPTED = "The app was closed before this finished, so nothing was changed.";
/** What a second turn's stream says while it waits for the one under way. */
export const WAITING = "The tutor is still on your last request; this one starts once it is done.";

/** The page's name for a turn it asks (sent with it), and the turn Stop names: by that, or by the id it followed. */
export const TurnKeySchema = z.string().min(1).max(64);
export const StopSchema = z.strictObject({ turn: z.number().int().optional(), key: TurnKeySchema.optional() });

/** The conversation beside a research space's copy. */
export const spaceConversation = (goalId: string) => `space:${goalId}`;
/** The conversation of a lesson (during it, or read again). */
export const lessonConversation = (sessionId: string) => `lesson:${sessionId}`;

const now = () => new Date().toISOString();

export class TutorTurns {
  readonly #store: Store;
  readonly #running = new Map<number, Running>();
  /** Each conversation's last turn, run or waiting: the next one waits for it. */
  readonly #tails = new Map<string, Promise<unknown>>();
  /** Turns Stop named by their page's key before they had started: they never start. */
  readonly #stoppedKeys = new Set<string>();

  constructor(store: Store) {
    this.#store = store;
  }

  /**
   * Start a turn in a conversation, after the one under way there, if any. `work` never needs to emit how it ended
   * unless it succeeded ("done"); a failure is sent as "error" with `describe(err)`, a Stop as "stopped". Null: Stop
   * named it (by its key) before it was started.
   */
  start(conversation: string, info: TurnInfo, work: (run: TurnRun) => Promise<void>, describe: (err: unknown) => string): Running | null {
    if (info.key && this.#stoppedKeys.delete(info.key)) return null;
    // A new turn: the ones that ended before it are no longer said (a failure is said until the next turn).
    this.forget(conversation);
    const { lastInsertRowid } = this.#store.db.run(
      "INSERT INTO tutor_turns (conversation, goal_id, kind, asked, quote, source_id, message_id, state, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)",
      conversation,
      info.goalId,
      info.kind,
      info.asked,
      info.quote,
      info.sourceId,
      info.messageId,
      now(),
    );
    const id = Number(lastInsertRowid);
    const abort = new AbortController();
    const running: Running = { id, conversation, key: info.key, abort, events: [], listeners: new Set(), ended: Promise.resolve({ event: "stopped", data: {} }) };
    const emit = (event: string, data: unknown) => this.#emit(running, { event, data });
    const before = this.#tails.get(conversation);
    if (before) emit("queued", { message: WAITING });
    const run: TurnRun = {
      id,
      signal: abort.signal,
      emit,
      changing: () => {
        this.#store.db.run("UPDATE tutor_turns SET changing = 1 WHERE id = ?", id);
        emit("changing", {});
      },
    };
    running.ended = this.#run(running, before, () => withUsage({ turnId: id }, () => work(run)), describe);
    this.#running.set(id, running);
    this.#tails.set(conversation, running.ended);
    return running;
  }

  async #run(running: Running, before: Promise<unknown> | undefined, work: () => Promise<void>, describe: (err: unknown) => string): Promise<TurnEvent> {
    await before?.catch(() => {});
    let last: TurnEvent;
    try {
      if (running.abort.signal.aborted) throw new CancelledError();
      this.#setState(running.id, "running");
      // (Stopped as it finished: what the work kept stands, as TS1's reply finished as Stop was pressed.)
      await work();
      this.#end(running.id, "done", null);
      last = running.events.at(-1) ?? { event: "done", data: {} };
    } catch (err) {
      last = this.#failed(running, err, describe);
      this.#emit(running, last);
    }
    this.#running.delete(running.id);
    if (this.#tails.get(running.conversation) === running.ended) this.#tails.delete(running.conversation);
    running.listeners.clear();
    return last;
  }

  /** How a turn that didn't finish ended: stopped (Stop pressed), or failed, said plainly and kept. */
  #failed(running: Running, err: unknown, describe: (err: unknown) => string): TurnEvent {
    if (running.abort.signal.aborted || err instanceof CancelledError) {
      this.#end(running.id, "stopped", null);
      return { event: "stopped", data: {} };
    }
    const message = describe(err);
    this.#end(running.id, "failed", message);
    return { event: "error", data: { message } };
  }

  #setState(id: number, state: "running"): void {
    this.#store.db.run("UPDATE tutor_turns SET state = ? WHERE id = ?", state, id);
  }

  #end(id: number, state: "done" | "failed" | "stopped", error: string | null): void {
    this.#store.db.run("UPDATE tutor_turns SET state = ?, error = ?, ended_at = ? WHERE id = ?", state, error, now(), id);
  }

  #emit(running: Running, e: TurnEvent): void {
    running.events.push(e);
    for (const listener of [...running.listeners]) {
      try {
        listener(e);
      } catch {
        // a page that has gone
      }
    }
  }

  /** The conversation's turn by its id, while it is under way or waiting; null once it has ended. */
  find(conversation: string, id: number): Running | null {
    const running = this.#running.get(id);
    if (running?.conversation !== conversation) return null;
    return running;
  }

  /** How a turn of the conversation that is no longer under way ended, as its stream's last event says it. */
  endOf(conversation: string, id: number): TurnEvent {
    const row = this.#store.db.get<{ state: string; error: string | null }>("SELECT state, error FROM tutor_turns WHERE id = ? AND conversation = ?", id, conversation);
    if (row?.state === "done") return { event: "done", data: {} };
    if (row?.state === "failed") return { event: "error", data: { message: row.error ?? INTERRUPTED } };
    return { event: "stopped", data: {} };
  }

  /** Listen to a turn: its events so far at once, then the rest. Null when it isn't running (it has ended). */
  follow(id: number, listener: TurnListener): Running | null {
    const running = this.#running.get(id);
    if (!running) return null;
    for (const e of running.events) listener(e);
    running.listeners.add(listener);
    return running;
  }

  /** Stop listening (the page went away): the turn goes on. */
  leave(id: number, listener: TurnListener): void {
    this.#running.get(id)?.listeners.delete(listener);
  }

  /**
   * Stop: the turn the page named, by its id (one it followed) or its key (one it asked, whose id it may not know yet),
   * is stopped, and nothing of it is kept; a turn asked after it goes on. A key no turn has yet is kept, so that turn
   * never starts. Naming none stops every turn of the conversation.
   */
  stop(conversation: string, which: { turn?: number | undefined; key?: string | undefined } = {}): number {
    const named = (r: Running) => {
      if (which.turn !== undefined) return r.id === which.turn;
      if (which.key !== undefined) return r.key === which.key;
      return true;
    };
    let stopped = 0;
    for (const running of this.#running.values()) {
      if (running.conversation !== conversation || !named(running)) continue;
      running.abort.abort();
      stopped++;
    }
    if (which.key !== undefined && stopped === 0) this.#keepStoppedKey(which.key);
    return stopped;
  }

  #keepStoppedKey(key: string): void {
    this.#stoppedKeys.add(key);
    // Only the last few: a key whose request never came is forgotten.
    if (this.#stoppedKeys.size > 100) this.#stoppedKeys.delete(this.#stoppedKeys.values().next().value!);
  }

  /** Whether a turn is under way or waiting in the conversation. */
  busy(conversation: string): boolean {
    return this.#tails.has(conversation);
  }

  /** Resolves once every turn of the conversation has ended (tests). */
  async settled(conversation: string): Promise<void> {
    while (this.#tails.has(conversation)) await this.#tails.get(conversation)!.catch(() => {});
  }

  /** The conversation's turn under way (the first, when others wait behind it), else its last one when it failed; else null. */
  current(conversation: string): TurnView | null {
    const open = this.#store.db.get<TurnRow>("SELECT * FROM tutor_turns WHERE conversation = ? AND state IN ('queued','running') ORDER BY id LIMIT 1", conversation);
    if (open) return this.#view(open);
    const last = this.#store.db.get<TurnRow>("SELECT * FROM tutor_turns WHERE conversation = ? ORDER BY id DESC LIMIT 1", conversation);
    if (last?.state === "failed") return this.#view(last);
    return null;
  }

  /** The goals with a turn under way, for the sidebar: which, and whether it is changing the copy or the lesson. */
  underWay(): { goalId: string; changing: boolean }[] {
    return this.#store.db
      .all<{ goal_id: string; changing: number; kind: TurnKind }>("SELECT goal_id, changing, kind FROM tutor_turns WHERE state IN ('queued','running') ORDER BY id")
      .map((r) => ({ goalId: r.goal_id, changing: r.changing === 1 || r.kind === "change" }));
  }

  /** Start over: the conversation's ended turns are forgotten (a failure isn't said again). */
  forget(conversation: string): void {
    this.#store.db.run("DELETE FROM tutor_turns WHERE conversation = ? AND state NOT IN ('queued','running')", conversation);
  }

  #view(r: TurnRow): TurnView {
    return {
      id: r.id,
      state: r.state as TurnView["state"],
      kind: r.kind,
      asked: r.asked,
      quote: r.quote,
      sourceId: r.source_id,
      messageId: r.message_id,
      changing: r.changing === 1,
      error: r.error,
      spent: spentOn(this.#store, r.id),
    };
  }
}

type TurnRow = { id: number; conversation: string; kind: TurnKind; asked: string; quote: string | null; source_id: number | null; message_id: number | null; state: string; changing: number; error: string | null };

/** What a turn's calls spent, from the usage ledger. */
function spentOn(store: Store, turnId: number): TurnView["spent"] {
  const r = store.db.get<{ calls: number; priced: number; cost: number | null; tokens: number }>(
    "SELECT COUNT(*) AS calls, COUNT(cost_usd) AS priced, SUM(cost_usd) AS cost, COALESCE(SUM(input + output + cache_read + cache_write), 0) AS tokens FROM model_calls WHERE turn_id = ?",
    turnId,
  )!;
  return { costUsd: r.priced > 0 ? (r.cost ?? 0) : null, tokens: r.tokens, calls: r.calls };
}

/**
 * When the gateway starts: a turn it was closed during is marked failed, said plainly, so a page doesn't wait on it
 * forever; and a change a reply offered that was being made then is offered again (RT6 left it claimed).
 */
export function recoverInterruptedTurns(store: Store): number {
  const failed = store.db.run("UPDATE tutor_turns SET state = 'failed', error = ?, ended_at = ? WHERE state IN ('queued','running')", INTERRUPTED, now()).changes;
  store.db.run("UPDATE space_messages SET data = json_set(data, '$.change.making', json('false')) WHERE json_extract(data, '$.change.making') = 1");
  return failed;
}

/** Each store's turns: they outlive the requests that started them. */
const turnsByStore = new WeakMap<Store, TutorTurns>();
export function tutorTurnsFor(store: Store): TutorTurns {
  let turns = turnsByStore.get(store);
  if (!turns) turnsByStore.set(store, (turns = new TutorTurns(store)));
  return turns;
}

/**
 * A turn's events as server-sent events, for as long as the page listens: first `turn` with its id, then each event,
 * ending with done, error or stopped. The page closing the connection stops listening, never the turn.
 */
export async function sendTurnEvents(res: ServerResponse, turns: TutorTurns, running: Running | null, ended: TurnEvent = { event: "stopped", data: {} }): Promise<void> {
  if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const write = (e: TurnEvent) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
  };
  if (!running) {
    // Stopped before it started, or ended before the page came back to it: how it ended.
    write(ended);
    res.end();
    return;
  }
  write({ event: "turn", data: { id: running.id } });
  const followed = turns.follow(running.id, write);
  res.on("close", () => turns.leave(running.id, write));
  if (!followed) write(await running.ended);
  else await running.ended;
  if (!res.writableEnded && !res.destroyed) res.end();
}
