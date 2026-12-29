import { PACKS, type ConceptDraft } from "../planner/draft.ts";
import { StateError } from "./errors.ts";
import type { PlanView, Store } from "./store.ts";

/**
 * Changes to a roadmap that is already approved (D94): what the goal's tutor can propose and the
 * learner apply. A concept or milestone is referred to by its id, or, for one added earlier in the
 * same set, by the key it was given there.
 */
export type RoadmapChange =
  | { op: "add"; key: string; title: string; masteryCriteria: string; estHours: number; pack?: (typeof PACKS)[number]; kind?: "knowledge" | "skill"; prereqs?: string[]; milestone: string; /** The concept it comes right after; absent: at the end of its milestone. */ after?: string | null }
  | { op: "remove"; concept: string }
  | { op: "known"; concept: string }
  /** Studied once (D93): this concept is the same as one of another goal (its id), and is studied there. */
  | { op: "sameAs"; concept: string; other: string }
  /** No longer the same as another goal's concept: studied here again. */
  | { op: "studyHere"; concept: string }
  | { op: "move"; concept: string; milestone?: string; /** null: first in its milestone. */ after?: string | null }
  | { op: "edit"; concept: string; title?: string; masteryCriteria?: string; /** null: its hours aren't set. */ estHours?: number | null; prereqs?: string[] }
  | { op: "addMilestone"; key: string; title: string; checkpoint: string; /** The milestone it comes right after; absent: last. */ after?: string | null }
  | { op: "editMilestone"; milestone: string; title?: string; checkpoint?: string };

/** One kind of change, by its `op`. */
export type ChangeOf<Op extends RoadmapChange["op"]> = Extract<RoadmapChange, { op: Op }>;

/** A change that can't be made, and which one of the set it was. */
export class RoadmapChangeError extends StateError {
  readonly index: number;
  constructor(index: number, message: string) {
    super("invalid", message);
    this.index = index;
  }
}

/** Refuses a change: throws a `RoadmapChangeError` naming which one of the set it was. */
export type Fail = (message: string) => never;

/**
 * What a set of changes works on, read once when the set starts and kept up to date as each change
 * is made. The arrays and maps are changed in place.
 */
export interface RoadmapState {
  store: Store;
  db: Store["db"];
  now: string;
  goalId: string;
  /** The approved plan, as it was before the set. */
  plan: PlanView;
  /** Where things stand: the concepts in order. */
  order: string[];
  /** The milestones in order. */
  milestones: string[];
  /** Each concept's milestone. */
  milestoneOf: Map<string, string>;
  /** The plan's own record of each concept. */
  draftOf: Map<string, ConceptDraft>;
  /** The key each concept added in this set was given, by its id. */
  newKey: Map<string, string>;
  /** The id of each concept added in this set, by its key. */
  refs: Map<string, string>;
  /** The id of each milestone added in this set, by its key. */
  mRefs: Map<string, string>;
  /** One plain line per change, as the learner is shown it. */
  lines: string[];
}

/** The state, with how the change being made is refused. */
export type ChangeContext = RoadmapState & { fail: Fail };

export const q = (s: string) => `"${s}"`;
export const hours = (h: number) => `${Math.round(h * 10) / 10} h`;

export const titleOf = (db: Store["db"], id: string) => db.get<{ title: string }>("SELECT title FROM concepts WHERE id = ?", id)!.title;
export const mTitle = (db: Store["db"], id: string) => db.get<{ title: string }>("SELECT title FROM milestones WHERE id = ?", id)!.title;

/** Reads where the goal's approved roadmap stands. Refuses a goal with no approved roadmap, and an empty set. */
export function readState(store: Store, now: string, goalId: string, changes: readonly RoadmapChange[]): RoadmapState {
  const db = store.db;
  const approved = db.get<{ id: number }>("SELECT id FROM plans WHERE goal_id = ? AND status = 'approved'", goalId);
  if (!approved) throw new StateError("conflict", "This goal has no approved roadmap to change.");
  if (!changes.length) throw new StateError("invalid", "No changes were given.");
  const plan = store.plan(approved.id)!;
  const base = plan.plan.draft;

  // Where things stand: concepts in order, each one's milestone, the milestones in order.
  const order = db.all<{ id: string }>("SELECT id FROM concepts WHERE goal_id = ? ORDER BY position, rowid", goalId).map((r) => r.id);
  const milestones = db.all<{ id: string }>("SELECT id FROM milestones WHERE goal_id = ? ORDER BY position", goalId).map((r) => r.id);
  const milestoneOf = new Map(
    db.all<{ concept_id: string; milestone_id: string }>("SELECT mc.concept_id, mc.milestone_id FROM milestone_concepts mc JOIN milestones m ON m.id = mc.milestone_id WHERE m.goal_id = ?", goalId).map((r) => [r.concept_id, r.milestone_id]),
  );
  // The plan's own record of each concept, found through its title (unique in a goal) before any renaming.
  const draftOf = new Map<string, ConceptDraft>();
  for (const id of order) {
    const d = base.concepts.find((c) => c.title === titleOf(db, id));
    if (d) draftOf.set(id, d);
  }
  return { store, db, now, goalId, plan, order, milestones, milestoneOf, draftOf, newKey: new Map(), refs: new Map(), mRefs: new Map(), lines: [] };
}

/** The id of a concept, from its id or the key it was added under in this set. */
export function conceptId(ctx: ChangeContext, ref: string): string {
  const added = ctx.refs.get(ref);
  if (added !== undefined) return added;
  if (ctx.order.includes(ref)) return ref;
  return ctx.fail(`There is no concept ${q(ref)} in this roadmap.`);
}

/** The id of a milestone, from its id or the key it was added under in this set. */
export function milestoneId(ctx: ChangeContext, ref: string): string {
  const added = ctx.mRefs.get(ref);
  if (added !== undefined) return added;
  if (ctx.milestones.includes(ref)) return ref;
  return ctx.fail(`There is no milestone ${q(ref)} in this roadmap.`);
}

export function checkText(ctx: ChangeContext, what: string, value: string, min: number, max: number): string {
  if (value.trim().length < min || value.trim().length > max) ctx.fail(`${what} must be ${min} to ${max} characters.`);
  return value.trim();
}

export function checkHours(ctx: ChangeContext, h: number): number {
  if (Number.isFinite(h) && h > 0 && h <= 80) return h;
  return ctx.fail("Hours must be more than 0 and at most 80.");
}

/** Put a concept right after another, or at the end (or start) of a milestone. */
export function place(ctx: ChangeContext, id: string, m: string | undefined, after: string | null | undefined): void {
  const { order, milestoneOf } = ctx;
  const at = order.indexOf(id);
  if (at >= 0) order.splice(at, 1);
  if (after) {
    if (after === id) ctx.fail("A concept can't come after itself.");
    order.splice(order.indexOf(after) + 1, 0, id);
    return;
  }
  const inM = order.filter((c) => milestoneOf.get(c) === m && c !== id);
  if (after === null && inM.length) order.splice(order.indexOf(inM[0]!), 0, id);
  else if (inM.length) order.splice(order.indexOf(inM.at(-1)!) + 1, 0, id);
  else order.push(id); // an empty milestone: its place comes from the milestone's (below)
}

export function setMilestone(ctx: ChangeContext, id: string, m: string): void {
  ctx.db.run("DELETE FROM milestone_concepts WHERE concept_id = ?", id);
  ctx.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES (?, ?)", m, id);
  ctx.milestoneOf.set(id, m);
}

export function setPrereqs(ctx: ChangeContext, id: string, wanted: readonly string[]): void {
  const { db } = ctx;
  db.run("DELETE FROM prereqs WHERE to_concept = ?", id);
  const needed = new Set(wanted.map((ref) => conceptId(ctx, ref)));
  for (const p of needed) {
    try {
      ctx.store.addPrereq(p, id);
    } catch (err) {
      ctx.fail(`${q(titleOf(db, id))} can't need ${q(titleOf(db, p))} first: ${(err as Error).message}`);
    }
  }
}

export function rename(ctx: ChangeContext, id: string, title: string): void {
  try {
    ctx.db.run("UPDATE concepts SET title = ? WHERE id = ?", title, id);
  } catch (err) {
    if (String(err).includes("UNIQUE")) ctx.fail(`This roadmap already has a concept called ${q(title)}.`);
    throw err;
  }
}
