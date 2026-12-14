import { describe, expect, it } from "vitest";
import type { QueueItem } from "./api.ts";
import { canRebuild, ordinal, rowState, upNext, type RowFacts, type RowState } from "./conceptRow.ts";

const item = (conceptId: string, state: QueueItem["state"]): QueueItem => ({
  id: `q-${conceptId}`,
  goalSlug: "g",
  goalStatement: "G",
  learnerId: "l",
  learnerName: null,
  conceptId,
  conceptTitle: conceptId,
  context: null,
  state,
  stage: null,
  message: null,
});
const facts = (f: Partial<RowFacts> = {}): RowFacts => ({ session: null, parked: [], queue: [], dueCards: 0, relaxed: false, ...f });

describe("a concept row's state (T4)", () => {
  it("is new until a lesson is queued, then follows the queue", () => {
    const c = { id: "a", status: "ready" as const };
    expect(rowState(c, facts()).kind).toBe("new");
    const queue = [item("x", "building"), item("y", "waiting"), item("a", "waiting")];
    expect(rowState(c, facts({ queue }))).toMatchObject({ kind: "queued", position: 2 });
    expect(rowState(c, facts({ queue: [item("a", "building")] })).kind).toBe("building");
    expect(rowState(c, facts({ queue: [item("a", "failed")] })).kind).toBe("failed");
    expect(rowState(c, facts({ queue: [item("a", "ready")] })).kind).toBe("built");
  });

  it("is built when the goal's lesson prepared ahead is on it, and open while a lesson on it is under way", () => {
    const c = { id: "a", status: "in_progress" as const };
    expect(rowState(c, facts({ session: { status: "ready", fresh: true, focusId: "a" } })).kind).toBe("built");
    // Prepared ahead, but out of date: built again when started, so not shown as built.
    expect(rowState(c, facts({ session: { status: "ready", fresh: false, focusId: "a" } })).kind).toBe("new");
    // Another concept's lesson says nothing about this one.
    expect(rowState(c, facts({ session: { status: "active", fresh: true, focusId: "b" } })).kind).toBe("new");
    // Under way comes first, even with a lesson in the queue.
    expect(rowState(c, facts({ session: { status: "active", fresh: true, focusId: "a" }, queue: [item("a", "ready")] })).kind).toBe("open");
    // A lesson set aside when another was opened (PK1): under way, it is continued; not started, it is started.
    expect(rowState(c, facts({ session: { status: "active", fresh: true, focusId: "b" }, parked: [{ conceptId: "a", status: "active" }] })).kind).toBe("open");
    expect(rowState(c, facts({ parked: [{ conceptId: "a", status: "ready" }] }))).toEqual({ kind: "built", item: null });
    // On a mastered concept it is a refresher the learner asked for: it is started from the row (reviews are in its menu).
    expect(rowState({ id: "a", status: "mastered" }, facts({ dueCards: 2, parked: [{ conceptId: "a", status: "ready" }] })).kind).toBe("built");
  });

  it("is due for review when mastered with cards due, and mastered otherwise", () => {
    const c = { id: "a", status: "mastered" as const };
    expect(rowState(c, facts({ dueCards: 4 }))).toEqual({ kind: "due", cards: 4 });
    expect(rowState(c, facts()).kind).toBe("mastered");
    // A refresher already queued shows as queued.
    expect(rowState(c, facts({ dueCards: 4, queue: [item("a", "waiting")] })).kind).toBe("queued");
  });

  it("is locked behind a checkpoint in strict mode, and studiable in relaxed mode", () => {
    const c = { id: "a", status: "locked" as const };
    expect(rowState(c, facts()).kind).toBe("locked");
    expect(rowState(c, facts({ relaxed: true })).kind).toBe("new");
  });

  it("shows a failed build only when nothing better stands", () => {
    const c = { id: "a", status: "in_progress" as const };
    expect(rowState(c, facts({ queue: [item("a", "failed"), { ...item("a", "ready"), id: "q2" }] })).kind).toBe("built");
    expect(rowState(c, facts({ queue: [item("a", "failed")], session: { status: "ready", fresh: true, focusId: "a" } })).kind).toBe("built");
    expect(rowState({ id: "a", status: "mastered" }, facts({ queue: [item("a", "failed")], dueCards: 2 })).kind).toBe("due");
    expect(rowState({ id: "a", status: "mastered" }, facts({ queue: [item("a", "failed")] })).kind).toBe("mastered");
  });

  it("counts places in the queue", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
  });
});

describe("a concept row while its lesson is built again (QL1)", () => {
  const c = { id: "a", status: "in_progress" as const };
  const again = (state: QueueItem["state"]): QueueItem => ({ ...item("a", state), rebuild: true });

  it("stays with the lesson there is while the new one waits and is built", () => {
    const underWay = { status: "active" as const, fresh: true, focusId: "a" };
    const preparedAhead = { status: "ready" as const, fresh: true, focusId: "a" };
    expect(rowState(c, facts({ session: underWay, queue: [again("waiting")] })).kind).toBe("open");
    expect(rowState(c, facts({ session: underWay, queue: [again("building")] })).kind).toBe("open");
    expect(rowState(c, facts({ session: preparedAhead, queue: [again("waiting")] }))).toEqual({ kind: "built", item: null });
    expect(rowState(c, facts({ parked: [{ conceptId: "a", status: "ready" }], queue: [again("building")] }))).toEqual({ kind: "built", item: null });
    expect(rowState(c, facts({ parked: [{ conceptId: "a", status: "active" }], queue: [again("failed")] })).kind).toBe("open");
  });

  it("offers the new lesson once it is ready, in place of one under way, set aside or prepared ahead", () => {
    const ready = again("ready");
    expect(rowState(c, facts({ session: { status: "active", fresh: true, focusId: "a" }, queue: [ready] }))).toEqual({ kind: "built", item: ready });
    expect(rowState(c, facts({ parked: [{ conceptId: "a", status: "active" }], queue: [ready] }))).toEqual({ kind: "built", item: ready });
    expect(rowState(c, facts({ session: { status: "ready", fresh: true, focusId: "a" }, queue: [ready] }))).toEqual({ kind: "built", item: ready });
  });

  it("is offered where there is a lesson to build again: built and not started, or under way; nowhere else", () => {
    const queued = item("a", "ready");
    const offered: RowState[] = [{ kind: "built", item: null }, { kind: "built", item: queued }, { kind: "open" }];
    const notOffered: RowState[] = [{ kind: "new" }, { kind: "queued", item: queued, position: 1 }, { kind: "building", item: queued }, { kind: "failed", item: queued }, { kind: "due", cards: 2 }, { kind: "mastered" }, { kind: "locked" }];
    expect(offered.map(canRebuild)).toEqual([true, true, true]);
    expect(notOffered.map(canRebuild)).toEqual(notOffered.map(() => false));
  });

  it("follows the queue like any lesson when the one it was to replace is gone", () => {
    expect(rowState(c, facts({ queue: [again("waiting")] })).kind).toBe("queued");
    expect(rowState(c, facts({ queue: [again("building")] })).kind).toBe("building");
  });
});

describe("what a goal's next lesson is about (upNext)", () => {
  const c = (id: string, status: "mastered" | "in_progress" | "ready" | "locked", apart: Partial<{ big: boolean; subgoal: { slug: string; statement: string; planned: boolean; mastered: number; total: number }; sameAs: { conceptId: string; title: string; goalSlug: string; goalStatement: string } }> = {}) => ({ id, status, ...apart });
  it("is this goal's own concept under way, then its next ready one, before anything studied apart", () => {
    expect(upNext([c("a", "mastered"), c("b", "ready"), c("c", "in_progress")])?.id).toBe("c");
    expect(upNext([c("big", "ready", { big: true }), c("b", "ready")])?.id).toBe("b");
    expect(upNext([c("sub", "in_progress", { subgoal: { slug: "s", statement: "S", planned: true, mastered: 0, total: 3 } }), c("b", "locked")])?.id).toBe("sub");
    expect(upNext([c("a", "mastered"), c("b", "locked")])).toBeUndefined();
  });
});
