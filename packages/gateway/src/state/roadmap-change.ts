import { DraftSchema, validateDraft, type Draft } from "../planner/draft.ts";
import { applyChange } from "./roadmap-change-ops.ts";
import { mTitle, q, readState, RoadmapChangeError, titleOf, type Fail, type RoadmapChange, type RoadmapState } from "./roadmap-change-state.ts";
import type { Store } from "./store.ts";
import { atLeastProficient } from "./mastery.ts";

export { RoadmapChangeError, type RoadmapChange } from "./roadmap-change-state.ts";

/** Thrown to undo a set that was only being tried. */
class DryRun extends Error {
  readonly lines: string[];
  constructor(lines: string[]) {
    super("dry run");
    this.lines = lines;
  }
}

/**
 * Apply a set of changes to a goal's approved roadmap, all or none. Returns one plain line per
 * change, as the learner is shown it. With `dryRun` nothing is kept: the lines say what would happen
 * (not to be called from inside another transaction, which would keep what was tried).
 *
 * What it won't do: remove a concept that has work recorded on it, a roadmap of its own, or that
 * another goal studies as its own; leave a concept before one it needs; leave the roadmap in a
 * shape a plan can't have (fewer than three concepts, an empty milestone, a cycle).
 */
export function changeRoadmap(store: Store, now: string, goalId: string, changes: readonly RoadmapChange[], opts: { dryRun?: boolean } = {}): string[] {
  const run = (): string[] => {
    const state = readState(store, now, goalId, changes);
    changes.forEach((change, index) => {
      const fail = (message: string): never => {
        throw new RoadmapChangeError(index, message);
      };
      applyChange({ ...state, fail }, change);
    });

    // The set as a whole: a refusal here names the last change.
    const last = changes.length - 1;
    const whole = (message: string): never => {
      throw new RoadmapChangeError(last, message);
    };
    removeEmptyMilestones(state, whole);
    const final = savePositions(state);
    checkPrereqsComeFirst(state, final, whole);
    const draft = rebuildDraft(state, final, whole);
    if (changes.some((c) => c.op === "known")) passMilestonesNowKnown(state);
    if (opts.dryRun) throw new DryRun(state.lines);
    keep(state, draft);
    return state.lines;
  };
  try {
    return store.db.tx(run);
  } catch (err) {
    if (err instanceof DryRun) return err.lines;
    throw err;
  }
}

/** A milestone left with nothing in it goes; a new one must have been filled. */
function removeEmptyMilestones(state: RoadmapState, whole: Fail): void {
  const { db, milestones, order, milestoneOf, mRefs, lines } = state;
  for (const m of [...milestones]) {
    if (order.some((c) => milestoneOf.get(c) === m)) continue;
    if ([...mRefs.values()].includes(m)) whole(`The new milestone ${q(mTitle(db, m))} has no concepts.`);
    // (Its checkpoint goes with it; what was graded there stays on the concepts.)
    lines.push(`Remove the milestone ${q(mTitle(db, m))}: nothing is left in it`);
    db.run("DELETE FROM milestones WHERE id = ?", m);
    milestones.splice(milestones.indexOf(m), 1);
  }
}

/** Writes the concepts' and the milestones' positions. Returns the concepts in their final order. */
function savePositions(state: RoadmapState): string[] {
  const { db, milestones, order, milestoneOf } = state;
  // Order: milestone by milestone, and within one as placed. (A roadmap without milestones keeps its one list.)
  let final = order;
  if (milestones.length) {
    const inMilestones = milestones.flatMap((m) => order.filter((c) => milestoneOf.get(c) === m));
    const outside = order.filter((c) => !milestoneOf.has(c));
    final = [...inMilestones, ...outside];
  }
  final.forEach((id, i) => db.run("UPDATE concepts SET position = ? WHERE id = ?", i, id));
  milestones.forEach((id, i) => db.run("UPDATE milestones SET position = ? WHERE id = ?", i, id));
  return final;
}

/** No concept may come before one it needs first. */
function checkPrereqsComeFirst(state: RoadmapState, final: readonly string[], whole: Fail): void {
  const { db } = state;
  const at = new Map(final.map((id, i) => [id, i]));
  for (const e of db.all<{ from_concept: string; to_concept: string }>("SELECT p.from_concept, p.to_concept FROM prereqs p JOIN concepts c ON c.id = p.to_concept WHERE c.goal_id = ?", state.goalId)) {
    if (at.get(e.from_concept)! > at.get(e.to_concept)!) whole(`${q(titleOf(db, e.to_concept))} would come before ${q(titleOf(db, e.from_concept))}, which it needs first.`);
  }
}

/** The plan's own record follows: it is what time fit, the plan file and a rebuild read. Refuses a roadmap in a shape a plan can't have. */
function rebuildDraft(state: RoadmapState, final: readonly string[], whole: Fail): Draft {
  const { db, milestones, milestoneOf, draftOf } = state;
  const base = state.plan.plan.draft;
  const keyOf = draftKeys(state, final);
  const concepts = final.map((id) => {
    const row = db.get<{ title: string; kind: "knowledge" | "skill"; pack: string; mastery_criteria: string; est_hours: number | null }>("SELECT title, kind, pack, mastery_criteria, est_hours FROM concepts WHERE id = ?", id)!;
    const prereqs = db.all<{ from_concept: string }>("SELECT from_concept FROM prereqs WHERE to_concept = ?", id).map((r) => keyOf.get(r.from_concept)!);
    const old = draftOf.get(id);
    return { ...(old ?? {}), key: keyOf.get(id)!, title: row.title, kind: row.kind, pack: row.pack, masteryCriteria: row.mastery_criteria, estHours: row.est_hours ?? old?.estHours ?? 1, prereqs };
  });
  const draft = DraftSchema.safeParse({
    ...base,
    concepts,
    milestones: milestones.map((m) => {
      const row = db.get<{ title: string; checkpoint: string }>("SELECT title, checkpoint FROM milestones WHERE id = ?", m)!;
      return { title: row.title, checkpoint: row.checkpoint, conceptKeys: final.filter((c) => milestoneOf.get(c) === m).map((c) => keyOf.get(c)!) };
    }),
  });
  if (!draft.success) return whole(invalidDraftMessage(draft.error.issues[0]!));
  const problems = validateDraft(draft.data);
  if (problems.length) whole(problems[0]!);
  return draft.data;
}

/** Each concept's key in the plan's record: the one it had, or a new one made from the key it was added under. */
function draftKeys(state: RoadmapState, final: readonly string[]): Map<string, string> {
  const { draftOf, newKey } = state;
  const keys = new Set(state.plan.plan.draft.concepts.map((c) => c.key));
  const keyOf = new Map<string, string>();
  for (const id of final) {
    let key = draftOf.get(id)?.key ?? (newKey.get(id) ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+/, "").slice(0, 40);
    if (!key) key = "concept";
    if (!draftOf.has(id)) {
      for (let n = 2; keys.has(key); n++) key = `${key.replace(/-\d+$/, "")}-${n}`;
      keys.add(key);
    }
    keyOf.set(id, key);
  }
  return keyOf;
}

/** Why the changed roadmap isn't one a plan can have, from the first thing the schema found. */
function invalidDraftMessage(issue: { path: PropertyKey[]; message: string }): string {
  if (issue.path[0] === "concepts" && issue.path.length === 1) return "A roadmap has between 3 and 60 concepts.";
  if (issue.path[0] === "milestones" && issue.path.length === 1) return "A roadmap has between 1 and 16 milestones.";
  return `The roadmap wouldn't be valid: ${issue.message}.`;
}

/**
 * Marked as known: a milestone whose every required concept is now proficient, mastered or placed counts as passed,
 * as after the starting-point check, so what comes after it isn't held behind a checkpoint with nothing to test.
 */
function passMilestonesNowKnown(state: RoadmapState): void {
  const { store, db, goalId, now } = state;
  const after = new Map(store.concepts(goalId).map((c) => [c.id, c]));
  for (const m of store.milestones(goalId)) {
    const required = m.conceptIds.filter((c) => !after.get(c)?.optional);
    if (!m.passedAt && required.length && required.every((c) => atLeastProficient(after.get(c)?.status ?? "locked"))) db.run("UPDATE milestones SET passed_at = ? WHERE id = ?", now, m.id);
  }
}

/** Keeps the set: the plan's record is saved, and what was prepared from the roadmap as it was is let go. */
function keep(state: RoadmapState, draft: Draft): void {
  const { store, db, goalId, plan, lines } = state;
  db.run("UPDATE plans SET body = ? WHERE id = ?", JSON.stringify({ ...plan.plan, draft }), plan.id);
  // Additions proposed for a higher target were written for the roadmap as it was: they are asked for again.
  db.run("UPDATE plan_extensions SET status = 'discarded' WHERE goal_id = ? AND status = 'draft'", goalId);
  // A lesson prepared from the roadmap as it was isn't the next lesson any more.
  store.discardUnstartedSessions(goalId);
  store.addJournal(goalId, "plan", `Roadmap changed: ${lines.join("; ")}.`);
}
