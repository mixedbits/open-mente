import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { INTERRUPTED, recoverInterruptedTurns, spaceConversation, TutorTurns, type TurnInfo } from "./tutor-turns.ts";

// JB1: a tutor's turns run as jobs of the gateway: one at a time in a conversation, only Stop ends one early, and one the
// gateway was closed during is marked failed when it starts again.

let home: string;
let store: Store;
let goalId: string;
let conversation: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-turns-"));
  store = new Store(statePath(home));
  goalId = store.createGoal({ kind: "competence", statement: "Read a paper", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" }).id;
  conversation = spaceConversation(goalId);
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

const info = (asked: string): TurnInfo => ({ goalId, kind: "reply", asked, quote: null, messageId: null });
const describeErr = (err: unknown) => (err as Error).message;

/** A turn's work that waits until it is let go. */
function held(): { work: () => Promise<void>; release: () => void; started: Promise<void> } {
  let release!: () => void;
  let began!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const started = new Promise<void>((r) => (began = r));
  return {
    work: async () => {
      began();
      await gate;
    },
    release,
    started,
  };
}

describe("tutor turns (JB1)", () => {
  it("run one at a time in a conversation: the second waits, and is told so", async () => {
    const turns = new TutorTurns(store);
    const first = held();
    const order: string[] = [];
    const a = turns.start(conversation, info("first"), Date.now(), async (run) => {
      await first.work();
      order.push("first");
      run.emit("done", {});
    }, describeErr)!;
    const b = turns.start(conversation, info("second"), Date.now(), async (run) => {
      order.push("second");
      run.emit("done", {});
    }, describeErr)!;
    await first.started;
    const events: string[] = [];
    turns.follow(b.id, (e) => events.push(e.event));
    expect(events).toEqual(["queued"]);
    expect(turns.current(conversation)).toMatchObject({ id: a.id, state: "running", asked: "first" });
    first.release();
    await turns.settled(conversation);
    expect(order).toEqual(["first", "second"]);
    expect(events).toEqual(["queued", "done"]);
    expect(turns.current(conversation)).toBeNull();
  });

  it("Stop stops the one under way and those waiting; a turn asked before a Stop that came first never starts", async () => {
    const turns = new TutorTurns(store);
    const first = held();
    // As a model call does: it ends when its signal aborts.
    const a = turns.start(conversation, info("first"), Date.now(), async (run) => {
      await first.work();
      if (run.signal.aborted) throw new Error("Request was aborted.");
    }, describeErr)!;
    let secondRan = false;
    const b = turns.start(conversation, info("second"), Date.now(), async () => {
      secondRan = true;
    }, describeErr)!;
    await first.started;
    expect(turns.stop(conversation)).toBe(2);
    first.release();
    expect((await a.ended).event).toBe("stopped");
    expect((await b.ended).event).toBe("stopped");
    expect(secondRan).toBe(false);
    // Nothing failed: a page that comes back has nothing to say.
    expect(turns.current(conversation)).toBeNull();
    // Asked just before Stop was pressed, but started after it: not started at all.
    expect(turns.start(conversation, info("late"), Date.now() - 1000, async () => {}, describeErr)).toBeNull();
  });

  it("a failure is kept and said, with what it spent, until the next turn", async () => {
    const turns = new TutorTurns(store);
    const a = turns.start(conversation, info("will fail"), Date.now(), async () => {
      store.db.run("INSERT INTO model_calls (ts, provider, model, input, output, cache_read, cache_write, duration_ms, status, fallback, background, cost_usd, turn_id) VALUES (?, 'anthropic', 'm', 1000, 200, 0, 0, 10, 'error', 0, 0, 0.012, ?)", new Date().toISOString(), a.id);
      throw new Error("The model couldn't be reached.");
    }, describeErr)!;
    expect(await a.ended).toEqual({ event: "error", data: { message: "The model couldn't be reached." } });
    expect(turns.current(conversation)).toMatchObject({ state: "failed", asked: "will fail", error: "The model couldn't be reached.", spent: { costUsd: 0.012, tokens: 1200, calls: 1 } });
    const b = turns.start(conversation, info("next"), Date.now(), async (run) => run.emit("done", {}), describeErr)!;
    await b.ended;
    expect(turns.current(conversation)).toBeNull();
  });

  it("the sidebar is told which goals have a turn under way, and whether it is changing something", async () => {
    const turns = new TutorTurns(store);
    const first = held();
    turns.start(conversation, info("change it"), Date.now(), async (run) => {
      run.changing();
      await first.work();
    }, describeErr);
    await first.started;
    expect(turns.underWay()).toEqual([{ goalId, changing: true }]);
    first.release();
    await turns.settled(conversation);
    expect(turns.underWay()).toEqual([]);
  });

  it("a restart marks the turns under way failed, with what they spent, and offers a claimed change again", async () => {
    // The gateway was closed during a turn: its row says running, a call was recorded, and an offered change is claimed.
    const turns = new TutorTurns(store);
    const first = held();
    const a = turns.start(conversation, info("keep only the English"), Date.now(), async (run) => {
      run.changing();
      await first.work();
    }, describeErr)!;
    await first.started;
    store.db.run("INSERT INTO model_calls (ts, provider, model, input, output, cache_read, cache_write, duration_ms, status, fallback, background, cost_usd, turn_id) VALUES (?, 'anthropic', 'm', 70000, 0, 0, 0, 10, 'ok', 0, 0, 0.21, ?)", new Date().toISOString(), a.id);
    const change = { request: "keep only the English", sourceId: 1, at: null, made: null, error: null, making: true };
    store.db.run("INSERT INTO space_messages (goal_id, role, text, quote, data, created_at) VALUES (?, 'tutor', 'I can do that.', NULL, ?, ?)", goalId, JSON.stringify({ sentences: [], dropped: 0, change }), new Date().toISOString());

    // Started again: a new process, with nothing in memory.
    expect(recoverInterruptedTurns(store)).toBe(1);
    const again = new TutorTurns(store);
    expect(again.current(conversation)).toMatchObject({ id: a.id, state: "failed", error: INTERRUPTED, changing: true, spent: { costUsd: 0.21, calls: 1 } });
    expect(again.underWay()).toEqual([]);
    const data = JSON.parse(store.db.get<{ data: string }>("SELECT data FROM space_messages")!.data);
    expect(data.change).toMatchObject({ making: false, made: null, error: null });
  });
});
