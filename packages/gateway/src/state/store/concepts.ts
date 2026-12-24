// Concepts and their prerequisites: a goal's concept graph, read in learning order.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { lengthByHours } from "../../session/lesson-length.ts";
import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import { packFor } from "../../packs/registry.ts";
import { atLeastProficient, conceptStatus, type ConceptStatus, type Level, type MasteryEstimate } from "../mastery.ts";
import type { Goal, ConceptInput, ConceptView } from "../store-types.ts";
import type { StoreContext } from "./context.ts";
import { notShared } from "./same-as.ts";

export function addConcept(ctx: StoreContext, goalId: string, c: ConceptInput): string {
  ctx.store.getGoal(goalId);
  const id = randomUUID();
  const position = ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM concepts WHERE goal_id = ?", goalId)!.n;
  try {
    ctx.db.run(
      "INSERT INTO concepts (id, goal_id, title, kind, pack, mastery_criteria, est_hours, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      goalId,
      c.title,
      c.kind ?? "knowledge",
      c.pack,
      c.masteryCriteria,
      c.estHours ?? null,
      position,
    );
  } catch (err) {
    if (String(err).includes("UNIQUE")) throw new StateError("conflict", `Concept "${c.title}" already exists in this goal.`);
    throw err;
  }
  ctx.db.run("INSERT INTO mastery (concept_id, estimate, confidence, evidence_count, updated_at) VALUES (?, NULL, 0, 0, ?)", id, ctx.iso());
  return id;
}

export function addPrereq(ctx: StoreContext, prereq: string, concept: string): void {
  if (prereq === concept) throw new StateError("invalid", "A concept can't be its own prerequisite.");
  const goals = ctx.db.all<{ goal_id: string }>("SELECT DISTINCT goal_id FROM concepts WHERE id IN (?, ?)", prereq, concept);
  if (goals.length !== 1 || ctx.db.all("SELECT 1 FROM concepts WHERE id IN (?, ?)", prereq, concept).length !== 2) {
    throw new StateError("invalid", "Both concepts must exist in the same goal.");
  }
  if (reaches(ctx, concept, prereq)) {
    throw new StateError("invalid", "That prerequisite would create a cycle.");
  }
  ctx.db.run("INSERT OR IGNORE INTO prereqs (from_concept, to_concept) VALUES (?, ?)", prereq, concept);
}

/** Is `target` reachable from `start` by following prerequisite → dependent edges? */
export function reaches(ctx: StoreContext, start: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === target) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const r of ctx.db.all<{ to_concept: string }>("SELECT to_concept FROM prereqs WHERE from_concept = ?", node)) {
      stack.push(r.to_concept);
    }
  }
  return false;
}

/** A concept's row, with its mastery row's columns beside it. */
type ConceptDbRow = {
  id: string;
  title: string;
  kind: "knowledge" | "skill";
  pack: string;
  mastery_criteria: string;
  est_hours: number | null;
  position: number;
  estimate: number | null;
  confidence: number | null;
  evidence_count: number | null;
};
type SameAs = NonNullable<ConceptView["sameAs"]>;
type Subgoal = NonNullable<ConceptView["subgoal"]>;

/** The level a mastery row remembers (D126): mastered, proficient, or neither. */
function levelOf(row: { proficient_at: string | null; mastered_at: string | null }): Level | null {
  if (row.mastered_at) return "mastered";
  if (row.proficient_at) return "proficient";
  return null;
}

/**
 * The concepts of this goal that are studied in another (D93), by id. Each takes the other concept's
 * mastery, placement and finished lessons, written over its own in the maps given.
 */
function studiedElsewhere(ctx: StoreContext, goalId: string, mastery: Map<string, MasteryEstimate>, placed: Set<string>, lessonsOf: Map<string | null, number>): Map<string, SameAs> {
  // Concepts that are the same as one in another goal (D93): where that one stands is where these stand.
  // (Read directly, not through `concepts()` of the other goal: two goals may each point at the other.)
  const sameOf = new Map<string, NonNullable<ConceptView["sameAs"]>>();
  for (const o of ctx.db.all<{ here: string; id: string; title: string; slug: string; statement: string; placed_at: string | null; estimate: number | null; confidence: number | null; evidence_count: number | null; proficient_at: string | null; mastered_at: string | null; lessons: number }>(
    `SELECT c.id AS here, o.id, o.title, g.slug, g.statement, o.placed_at, m.estimate, m.confidence, m.evidence_count, m.proficient_at, m.mastered_at,
       (SELECT COUNT(*) FROM sessions s WHERE s.goal_id = o.goal_id AND s.status = 'done' AND json_extract(s.blueprint, '$.focus.conceptId') = o.id) AS lessons
     FROM concepts c JOIN concepts o ON o.id = c.same_as JOIN goals g ON g.id = o.goal_id LEFT JOIN mastery m ON m.concept_id = o.id WHERE c.goal_id = ?`,
    goalId,
  )) {
    sameOf.set(o.here, { conceptId: o.id, title: o.title, goalSlug: o.slug, goalStatement: o.statement });
    mastery.set(o.here, { estimate: o.estimate, confidence: o.confidence ?? 0, evidenceCount: o.evidence_count ?? 0, level: levelOf(o) });
    // Placed out in either goal counts (until confident evidence says otherwise, as for any placement).
    if (o.placed_at) placed.add(o.here);
    lessonsOf.set(o.here, o.lessons);
  }
  return sameOf;
}

/** The concepts of this goal studied in a roadmap of their own, by id, with how far that roadmap is. */
function ownRoadmaps(ctx: StoreContext, goalId: string): Map<string, Subgoal> {
  // Concepts broken down into sub-goals (H2): their progress is the sub-goal's required concepts.
  const subOf = new Map<string, NonNullable<ConceptView["subgoal"]>>();
  for (const g of ctx.db.all<{ id: string; slug: string; statement: string; parent_concept_id: string }>(
    "SELECT id, slug, statement, parent_concept_id FROM goals WHERE parent_goal_id = ? AND parent_concept_id IS NOT NULL",
    goalId,
  )) {
    const required = ctx.store.concepts(g.id).filter((c) => !c.optional);
    subOf.set(g.parent_concept_id, { slug: g.slug, statement: g.statement, planned: required.length > 0, mastered: required.filter((c) => atLeastProficient(c.status)).length, total: required.length });
  }
  // Topics covered by a goal the learner already has (D96): the same, but that goal is its own, and may cover topics elsewhere too.
  for (const r of ctx.db.all<{ id: string; goal: string; slug: string; statement: string }>(
    "SELECT c.id, g.id AS goal, g.slug, g.statement FROM concepts c JOIN goals g ON g.id = c.covered_by WHERE c.goal_id = ?",
    goalId,
  )) {
    const required = ctx.store.concepts(r.goal).filter((c) => !c.optional);
    subOf.set(r.id, { slug: r.slug, statement: r.statement, planned: required.length > 0, mastered: required.filter((c) => atLeastProficient(c.status)).length, total: required.length, shared: true });
  }
  return subOf;
}

/**
 * A broken-down concept's status: proficient when every required concept of its roadmap is proficient or mastered
 * (`mastered` counts those); in progress once any is; else as its prerequisites allow.
 */
function subgoalStatus(sub: Subgoal, prereqsDone: boolean): ConceptStatus {
  if (sub.total > 0 && sub.mastered === sub.total) return "proficient";
  if (sub.mastered > 0) return "in_progress";
  return prereqsDone ? "ready" : "locked";
}

/** The milestone each gated concept waits for, by concept id (empty unless the goal is strict). */
function strictGates(ctx: StoreContext, goalId: string, rows: ConceptDbRow[], subOf: Map<string, Subgoal>, sameOf: Map<string, SameAs>, isDone: (id: string) => boolean): Map<string, string> {
  // Strict mode (DESIGN §10): a milestone's concepts wait for every earlier checkpoint to be passed.
  const goal = ctx.store.getGoal(goalId);
  const gateOf = new Map<string, string>();
  if (goal.mode === "strict") {
    const ms = ctx.db.all<{ id: string; title: string; passed_at: string | null }>("SELECT id, title, passed_at FROM milestones WHERE goal_id = ? ORDER BY position", goalId);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const packOf = new Map(rows.filter((r) => !(r as unknown as { optional: number }).optional).map((r) => [r.id, { pack: r.pack, kind: r.kind }]));
    let blocking: string | null = null;
    const earlier = new Set<string>();
    for (const m of ms) {
      const members = ctx.db.all<{ concept_id: string }>("SELECT concept_id FROM milestone_concepts WHERE milestone_id = ?", m.id).map((r) => r.concept_id);
      // A concept also in the blocking (or an earlier) milestone isn't gated by it.
      if (blocking) for (const c of members) if (!earlier.has(c)) gateOf.set(c, blocking);
      for (const c of members) earlier.add(c);
      // A milestone with nothing required that can be tested has no checkpoint to pass: it never blocks.
      // (Nor one that only a plugin can test: turning it on or off mustn't lock what is under way.)
      // Topics with their own roadmap (or waiting for one) aren't in the checkpoint: they hold the
      // milestone only until they're proficient there, so one made of such topics can't lock the rest forever.
      // Nor are concepts studied in another goal (D93).
      const apart = (c: string) => subOf.has(c) || sameOf.has(c) || !!(byId.get(c) as unknown as { big: number } | undefined)?.big;
      const checkpoint = members.some((c) => packOf.has(c) && packFor(packOf.get(c)!) && !apart(c));
      const waiting = members.some((c) => packOf.has(c) && apart(c) && !isDone(c));
      if (!m.passed_at && !blocking && (checkpoint || waiting)) blocking = m.title;
    }
  }
  return gateOf;
}

/** The concepts in a valid learning order: prerequisites first, ties by creation order. */
function learningOrder(rows: ConceptDbRow[], edges: { from_concept: string; to_concept: string }[], prereqsOf: Map<string, string[]>): ConceptDbRow[] {
  // Kahn's algorithm, picking the earliest-created ready concept each step.
  const indegree = new Map(rows.map((r) => [r.id, prereqsOf.get(r.id)!.length]));
  const order: typeof rows = [];
  const remaining = [...rows];
  while (remaining.length) {
    const i = remaining.findIndex((r) => indegree.get(r.id) === 0);
    const next = remaining.splice(i === -1 ? 0 : i, 1)[0]!;
    order.push(next);
    for (const e of edges) if (e.from_concept === next.id) indegree.set(e.to_concept, (indegree.get(e.to_concept) ?? 1) - 1);
  }
  return order;
}

export function concepts(ctx: StoreContext, goalId: string): ConceptView[] {
  const rows = ctx.db.all<ConceptDbRow>(
    `SELECT c.*, m.estimate, m.confidence, m.evidence_count, m.proficient_at, m.mastered_at FROM concepts c
     LEFT JOIN mastery m ON m.concept_id = c.id WHERE c.goal_id = ? ORDER BY c.position`,
    goalId,
  );
  const edges = ctx.db.all<{ from_concept: string; to_concept: string }>(
    `SELECT p.from_concept, p.to_concept FROM prereqs p JOIN concepts c ON c.id = p.to_concept WHERE c.goal_id = ?`,
    goalId,
  );
  const misconceptions = ctx.db.all<{ concept_id: string; description: string }>(
    `SELECT mi.concept_id, mi.description FROM misconceptions mi JOIN concepts c ON c.id = mi.concept_id
     WHERE c.goal_id = ? AND mi.status = 'open' ORDER BY mi.created_at`,
    goalId,
  );

  // Lessons finished on each concept: progress the roadmap can show before the concept is proficient.
  const lessonsOf = new Map(
    ctx.db
      .all<{ concept: string | null; n: number }>("SELECT json_extract(blueprint, '$.focus.conceptId') AS concept, COUNT(*) AS n FROM sessions WHERE goal_id = ? AND status = 'done' GROUP BY concept", goalId)
      .map((r) => [r.concept, r.n]),
  );
  const prereqsOf = new Map<string, string[]>(rows.map((r) => [r.id, []]));
  for (const e of edges) prereqsOf.get(e.to_concept)?.push(e.from_concept);

  const mastery = new Map<string, MasteryEstimate>(
    rows.map((r) => [r.id, { estimate: r.estimate, confidence: r.confidence ?? 0, evidenceCount: r.evidence_count ?? 0, level: levelOf(r as unknown as { proficient_at: string | null; mastered_at: string | null }) }]),
  );
  const statusOf = new Map<string, ConceptStatus>();
  const placed = new Set(rows.filter((r) => (r as unknown as { placed_at: string | null }).placed_at).map((r) => r.id));
  const sameOf = studiedElsewhere(ctx, goalId, mastery, placed, lessonsOf);
  const subOf = ownRoadmaps(ctx, goalId);
  const subMastered = (id: string) => {
    const sub = subOf.get(id)!;
    return sub.total > 0 && sub.mastered === sub.total;
  };
  // Proficient or Mastered: what unlocks a concept's dependents (D126).
  const isDone = (id: string) => (subOf.has(id) ? subMastered(id) : atLeastProficient(conceptStatus(mastery.get(id), true, placed.has(id))));

  const gateOf = strictGates(ctx, goalId, rows, subOf, sameOf, isDone);
  const order = learningOrder(rows, edges, prereqsOf);

  return order.map((r) => {
    const prereqs = prereqsOf.get(r.id)!;
    let status = conceptStatus(mastery.get(r.id), prereqs.every(isDone), placed.has(r.id));
    const sub = subOf.get(r.id);
    if (sub) status = subgoalStatus(sub, prereqs.every(isDone));
    const gatedBy = status === "ready" ? (gateOf.get(r.id) ?? null) : null;
    if (gatedBy) status = "locked";
    statusOf.set(r.id, status);
    return {
      id: r.id,
      title: r.title,
      kind: r.kind,
      pack: r.pack,
      masteryCriteria: r.mastery_criteria,
      estHours: r.est_hours,
      lessonLength: (r as unknown as { lesson_length: ConceptView["lessonLength"] }).lesson_length ?? null,
      autoLength: lengthByHours(r.est_hours),
      prereqs,
      mastery: mastery.get(r.id)!,
      lessons: lessonsOf.get(r.id) ?? 0,
      status,
      openMisconceptions: misconceptions.filter((m) => m.concept_id === r.id).map((m) => m.description),
      placed: placed.has(r.id),
      gatedBy,
      optional: !!(r as unknown as { optional: number }).optional,
      big: (r as unknown as { big: number }).big === 1,
      ...((r as unknown as { big: number }).big === -1 ? { oneConcept: true } : {}),
      ...(sub ? { subgoal: sub } : {}),
      ...(sameOf.has(r.id) ? { sameAs: sameOf.get(r.id)! } : {}),
    };
  });
}

export function setBig(ctx: StoreContext, conceptId: string, big: boolean): void {
  ctx.db.tx(() => {
    const { goal, concept } = ctx.store.conceptWithGoal(conceptId);
    if (big && (concept.subgoal || atLeastProficient(concept.status))) throw new StateError("conflict", "This concept is proficient or already has its own roadmap.");
    if (big) notShared(ctx, conceptId, "become a big topic");
    ctx.db.run("UPDATE concepts SET big = ? WHERE id = ?", big ? 1 : -1, conceptId);
    const approved = ctx.db.get<{ id: number; body: string }>("SELECT id, body FROM plans WHERE goal_id = ? AND status = 'approved'", goal.id);
    if (approved) {
      const body = JSON.parse(approved.body) as { draft: { concepts: { title: string; big?: boolean | null }[] } };
      const c = body.draft.concepts.find((x) => x.title === concept.title);
      if (c) {
        c.big = big;
        ctx.db.run("UPDATE plans SET body = ? WHERE id = ?", JSON.stringify(body), approved.id);
      }
    }
    ctx.store.addJournal(goal.id, "plan", big ? `"${concept.title}" marked as a big topic: it gets its own roadmap.` : `"${concept.title}" is studied in lessons, as one concept.`);
  });
}

export function optionalTitles(ctx: StoreContext, goalId: string): Set<string> {
  return new Set(ctx.db.all<{ title: string }>("SELECT title FROM concepts WHERE goal_id = ? AND optional = 1", goalId).map((r) => r.title));
}

export function conceptWithGoal(ctx: StoreContext, conceptId: string): { goal: Goal; concept: ConceptView } {
  const row = ctx.db.get<{ goal_id: string }>("SELECT goal_id FROM concepts WHERE id = ?", conceptId);
  if (!row) throw new StateError("not_found", "Concept not found.");
  const goal = ctx.store.getGoal(row.goal_id);
  return { goal, concept: ctx.store.concepts(goal.id).find((c) => c.id === conceptId)! };
}
