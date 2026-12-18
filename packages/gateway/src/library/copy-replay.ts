import { StateError, type Store } from "../state/store.ts";
import { ChangeOpSchema, tryChange, type ChangeMode, type ChangeOp } from "./copy-changes.ts";
import { copyVersion, makeChange, modeOf } from "./copy-history.ts";
import { getSnapshot, type Block, type Snapshot } from "./reader.ts";

/**
 * A new copy, and the changes made to the old one (RT4, D138, DESIGN §13k). When a new copy of a source is saved, the
 * old copy's changes are kept as a record (`snapshot_past_changes`). The new copy is offered them again: each operation
 * is put on the block of the new copy that has its block's text, and checked again by RT2's code. What fits is made
 * only on **Make it** (D135); no model is called.
 */

/** A change made to the old copy: its operations as made, the copy before it, and what each operation did, in words. */
interface KeptChange {
  ops: ChangeOp[];
  before: Block[];
  lines: string[];
  /** How it was asked: its checks are made again as they were (RT8). Without it, the strict checks of a clean-up. */
  mode?: ChangeMode;
}

/** What the new copy is offered: the operations that fit, as changes to make in turn, and each old operation with why it doesn't fit. */
export interface ReplayPlan {
  /** The copy it was worked out for. */
  version: string;
  /** Each a change to make, on the copy as the one before it leaves it. */
  steps: ChangeOp[][];
  /** How each step was asked, its checks made as they were. */
  modes: ChangeMode[];
  /** Every operation of the old changes, in order: its line, and why it doesn't fit (null when it does). */
  outcomes: { line: string; refused: string | null }[];
  /** How many operations fit. */
  fit: number;
  /** How many changes the old copy had, and how many of them fit, whole or in part. */
  changes: number;
  fitChanges: number;
}

const NOT_FOUND = "Its text isn't in the new copy as it was, or can't be told apart there.";

/** The old copy's changes, kept when a new copy was saved; oldest first. None when there is no record. */
export function keptChanges(store: Store, sourceId: number): KeptChange[] {
  return store.db
    .all<{ ops: string; before: string; lines: string; asked: string | null; mode: string | null }>("SELECT ops, before, lines, asked, mode FROM snapshot_past_changes WHERE source_id = ? ORDER BY id", sourceId)
    .map((r) => ({ ops: ChangeOpSchema.array().parse(JSON.parse(r.ops)), before: JSON.parse(r.before) as Block[], lines: JSON.parse(r.lines) as string[], mode: modeOf(r.mode, r.asked) }));
}

/** What the old changes would do to `blocks`, the new copy. Nothing is changed. */
export function replayPlan(kept: KeptChange[], blocks: Block[]): ReplayPlan {
  const version = copyVersion(blocks);
  const steps: ChangeOp[][] = [];
  const modes: ChangeMode[] = [];
  const outcomes: ReplayPlan["outcomes"] = [];
  let copy = blocks;
  for (const change of kept) {
    const placeOf = blockFinder(change.before, copy);
    // Each operation in order: refused here when its blocks aren't found, else as the checks find it.
    const results: (string | null | undefined)[] = [];
    const placed: ChangeOp[] = [];
    for (const op of change.ops) {
      const moved = withBlocks(op, placeOf);
      if (moved) {
        placed.push(moved);
        results.push(undefined);
      } else {
        results.push(NOT_FOUND);
      }
    }
    const mode = change.mode ?? "clean_up";
    const tried = tryChange(copy, placed, mode);
    let next = 0;
    change.ops.forEach((_, k) => {
      let refused = results[k];
      if (refused === undefined) refused = tried.outcomes[next++]!.refused;
      outcomes.push({ line: change.lines[k] ?? "A change", refused });
    });
    const passing = tried.outcomes.filter((o) => o.refused === null).map((o) => o.op);
    if (passing.length) {
      steps.push(passing);
      modes.push(mode);
      copy = tried.blocks;
    }
  }
  return { version, steps, modes, outcomes, fit: outcomes.filter((o) => o.refused === null).length, changes: kept.length, fitChanges: steps.length };
}

/** The offer for a copy: null when there is no record of an old copy's changes. */
export function replayOffer(store: Store, snapshot: Snapshot): ReplayPlan | null {
  const kept = keptChanges(store, snapshot.sourceId);
  if (!kept.length) return null;
  return replayPlan(kept, snapshot.blocks);
}

/**
 * **Make it**: the changes that fit, worked out again against the copy as it is now, when it is still the copy
 * `version` names; each made as its own change, so Undo takes them back one by one. The record is let go of.
 */
export function replayChanges(store: Store, sourceId: number, version: string): Snapshot {
  return store.db.tx(() => {
    const snapshot = getSnapshot(store, sourceId);
    if (!snapshot) throw new StateError("not_found", "This resource has no saved copy.");
    if (copyVersion(snapshot.blocks) !== version) throw new StateError("conflict", "The copy has changed since this was proposed. Reload to see it.");
    const plan = replayPlan(keptChanges(store, sourceId), snapshot.blocks);
    if (!plan.steps.length) throw new StateError("invalid", "None of the old copy's changes fit this copy.");
    plan.steps.forEach((ops, i) => {
      const now = getSnapshot(store, sourceId)!;
      makeChange(store, sourceId, ops, copyVersion(now.blocks), new Date(), { asked: null, summary: null, mode: plan.modes[i]! });
    });
    leaveKeptChanges(store, sourceId);
    return getSnapshot(store, sourceId)!;
  });
}

/** **Leave them**: the record of the old copy's changes is let go of. */
export function leaveKeptChanges(store: Store, sourceId: number): void {
  store.db.run("DELETE FROM snapshot_past_changes WHERE source_id = ?", sourceId);
}

/** What makes a block the same block in another copy: its kind and its text. */
const keyOf = (block: Block) => `${block.type}\u0000${block.text}`;

/** Where each kind-and-text is in a copy, in order. */
function placesByKey(blocks: Block[]): Map<string, number[]> {
  const places = new Map<string, number[]>();
  blocks.forEach((block, i) => places.set(keyOf(block), [...(places.get(keyOf(block)) ?? []), i]));
  return places;
}

/**
 * Where a block of the old copy is in the new one: the block with the same kind and text. A text found as often in both
 * (a running head on every page) is matched in order, and only when the blocks before and after each are the same too.
 * Text found a different number of times, or no text, is not found: an operation is never put on a block it may not
 * have meant.
 */
function blockFinder(old: Block[], now: Block[]): (id: number) => number | null {
  const oldPlaces = placesByKey(old);
  const nowPlaces = placesByKey(now);
  const before = (blocks: Block[], i: number) => (i > 0 ? keyOf(blocks[i - 1]!) : "");
  const after = (blocks: Block[], i: number) => (i + 1 < blocks.length ? keyOf(blocks[i + 1]!) : "");
  return (id) => {
    const block = old[id];
    if (!block || !block.text.trim()) return null;
    const there = oldPlaces.get(keyOf(block))!;
    const here = nowPlaces.get(keyOf(block)) ?? [];
    if (there.length !== here.length) return null;
    const k = there.indexOf(id);
    const match = here[k]!;
    if (there.length === 1) return match;
    if (before(old, id) !== before(now, match) || after(old, id) !== after(now, match)) return null;
    return match;
  };
}

/** An operation with its blocks put on the new copy's; null when one of them isn't found. */
function withBlocks(op: ChangeOp, placeOf: (id: number) => number | null): ChangeOp | null {
  if (op.op === "move") {
    const blocks = allPlaced(op.blocks, placeOf);
    const after = op.after === undefined ? undefined : placeOf(op.after);
    const beforeBlock = op.before === undefined ? undefined : placeOf(op.before);
    if (!blocks || after === null || beforeBlock === null) return null;
    const moved: ChangeOp = { op: "move", blocks };
    if (after !== undefined) moved.after = after;
    if (beforeBlock !== undefined) moved.before = beforeBlock;
    return moved;
  }
  if (op.op === "merge" || op.op === "table") {
    const blocks = allPlaced(op.blocks, placeOf);
    if (!blocks) return null;
    return { ...op, blocks };
  }
  if (op.op === "add") {
    const after = placeOf(op.after);
    return after === null ? null : { ...op, after };
  }
  // A rule is kept on the blocks it changed, each alone: it is applied again there.
  if (op.op === "remove_script" || op.op === "remove_repeated") {
    if (op.from === undefined || op.to === undefined) return null;
    const from = placeOf(op.from);
    const to = placeOf(op.to);
    return from === null || to === null ? null : { ...op, from, to };
  }
  const block = placeOf(op.block);
  if (block === null) return null;
  return { ...op, block };
}

function allPlaced(ids: number[], placeOf: (id: number) => number | null): number[] | null {
  const placed: number[] = [];
  for (const id of ids) {
    const at = placeOf(id);
    if (at === null) return null;
    placed.push(at);
  }
  return placed;
}
