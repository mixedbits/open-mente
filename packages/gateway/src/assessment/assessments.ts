import { canBeAnswered } from "../packs/plugin/pack.ts";
import { sourceTextsFor } from "../library/library.ts";
import { randomUUID } from "node:crypto";
import type { ArtLibrary } from "../art/library.ts";
import type { Config } from "../config.ts";
import { withBuildRecord } from "../models/build-record.ts";
import { conceptPrompt, type ChosenPrompt } from "../models/chosen-prompt.ts";
import { CancelledError, type ModelTarget, type Streamer } from "../models/runtime.ts";
import { generateItems } from "../packs/generate.ts";
import { packFor } from "../packs/registry.ts";
import { keepRecord } from "../state/build-records.ts";
import { atLeastProficient, itemWeight } from "../state/mastery.ts";
import { StateError, type ConceptView, type Goal, type Store } from "../state/store.ts";
import type { Verifier } from "../verify/verifier.ts";
import { withUsage } from "../usage/scope.ts";

/**
 * Assessments (M6, DESIGN §8.2 step 4 and §10): the starting-point check (placement) and checkpoint
 * exams per milestone. Questions come from the same packs as practice (proven before they're shown),
 * but exam rules apply while an assessment is open: no hints, no solutions, no feedback until it's finished. An answer
 * can be changed until then (CQ2): the latest replaces it, and nothing of how either did is shown. Results are
 * computed by code.
 */
export type AssessmentKind = "diagnostic" | "checkpoint";
export type AssessmentStatus = "preparing" | "open" | "done" | "abandoned";

/**
 * Assessments ask for a pledge ("on my own, no notes or help") when the goal is strict or its
 * course forbids outside help (DESIGN §10–11).
 */
export const needsPledge = (goal: Goal) => goal.mode === "strict" || goal.integrity === "no_outside_help";

/** Pass mark for a checkpoint, and for placing out of a concept. */
export const PASS = 0.8;
/** At most this many concepts in one assessment. */
const MAX_CONCEPTS = 6;

export interface ConceptResult {
  conceptId: string;
  title: string;
  score: number;
  answered: number;
  total: number;
}

export interface AssessmentResult {
  concepts: ConceptResult[];
  /** Diagnostic: concepts placed out of (tested ones and their prerequisites). */
  placed: string[];
  /** Checkpoint: passed the milestone. */
  passed: boolean;
}

export interface AssessmentRow {
  id: string;
  goalId: string;
  kind: AssessmentKind;
  milestoneId: string | null;
  status: AssessmentStatus;
  conceptIds: string[];
  result: AssessmentResult | null;
  score: number | null;
  createdAt: string;
  finishedAt: string | null;
}

export type AssessmentProgress = { stage: "writing"; concept: string; done: number; total: number };

export interface AssessmentDeps {
  store: Store;
  streamer: Streamer;
  verifier?: Verifier | undefined;
  art?: ArtLibrary | undefined;
  resolve?: (ref: string, config: Config) => Promise<ModelTarget>;
  now?: () => Date;
}

type Row = { id: string; goal_id: string; kind: AssessmentKind; milestone_id: string | null; status: AssessmentStatus; concept_ids: string; result: string | null; score: number | null; created_at: string; finished_at: string | null };
const toRow = (r: Row): AssessmentRow => ({
  id: r.id, goalId: r.goal_id, kind: r.kind, milestoneId: r.milestone_id, status: r.status, conceptIds: JSON.parse(r.concept_ids) as string[],
  result: r.result ? (JSON.parse(r.result) as AssessmentResult) : null, score: r.score, createdAt: r.created_at, finishedAt: r.finished_at,
});

/** Spread `k` picks evenly over a list (first and last included). */
export function spread<T>(list: T[], k: number): T[] {
  if (list.length <= k) return list;
  return [...new Set(Array.from({ length: k }, (_, i) => Math.round((i * (list.length - 1)) / (k - 1))))].map((i) => list[i]!);
}

/** Why a check made while another was started isn't opened (PX4): the started one is kept, answers and all. */
export const KEPT_STARTED = "You started answering the check this was replacing, so it was kept.";

export class Assessments {
  readonly #d: AssessmentDeps;
  constructor(deps: AssessmentDeps) {
    this.#d = deps;
  }

  /** On startup: an assessment left "preparing" by a crash or quit is abandoned, so its questions don't stay hidden. */
  static recoverInterrupted(store: Store): number {
    return store.db.run("UPDATE assessments SET status = 'abandoned' WHERE status = 'preparing'").changes;
  }

  #now(): string {
    return (this.#d.now?.() ?? new Date()).toISOString();
  }

  get(id: string): AssessmentRow {
    const r = this.#d.store.db.get<Row>("SELECT * FROM assessments WHERE id = ?", id);
    if (!r) throw new StateError("not_found", "Assessment not found.");
    return toRow(r);
  }

  list(goalId: string): AssessmentRow[] {
    return this.#d.store.db.all<Row>("SELECT * FROM assessments WHERE goal_id = ? ORDER BY created_at DESC", goalId).map(toRow);
  }

  /**
   * Which concepts to test. Diagnostic: up to 6 not-yet-proficient concepts spread over the roadmap
   * (in learning order), so passing a later one places you past everything before it. Checkpoint:
   * the milestone's concepts. Only concepts with a practice pack can be tested.
   */
  pick(goal: Goal, kind: AssessmentKind, milestoneId: string | null): ConceptView[] {
    // Optional concepts (beyond a lowered target) aren't tested.
    // Nor are concepts with their own roadmap (H2): they're assessed there.
    const concepts = this.#d.store.concepts(goal.id).filter((c) => packFor(c, goal.id) && !c.optional && !c.subgoal && !c.big && !c.sameAs);
    if (kind === "diagnostic") return spread(concepts.filter((c) => !atLeastProficient(c.status)), MAX_CONCEPTS);
    const m = this.#d.store.milestones(goal.id).find((x) => x.id === milestoneId);
    if (!m) throw new StateError("not_found", "Milestone not found.");
    // (Its own concepts always, with those an exam row added: one moved in since is still tested.)
    return spread(concepts.filter((c) => m.conceptIds.includes(c.id) || !!m.covers?.includes(c.id)), MAX_CONCEPTS);
  }

  /** Strict mode: a checkpoint is taken once its concepts are proficient (or mastered). Relaxed: any time. */
  checkpointReady(goal: Goal, milestoneId: string): boolean {
    const m = this.#d.store.milestones(goal.id).find((x) => x.id === milestoneId);
    if (!m) return false;
    // Only what can be tested counts: a "general" concept can't hold a checkpoint shut.
    const concepts = this.#d.store.concepts(goal.id).filter((c) => m.conceptIds.includes(c.id) && packFor(c, goal.id) && !c.optional);
    // Topics with their own roadmap aren't asked about here; with nothing else to ask, there's no checkpoint.
    if (concepts.every((c) => c.subgoal || c.big || c.sameAs)) return false;
    return goal.mode === "relaxed" || concepts.every((c) => atLeastProficient(c.status));
  }

  /**
   * Why an assessment can't be made now (a pledge missing, a checkpoint not open yet, nothing to ask), as the
   * error `create` throws; nothing when it can. The queue checks this when a checkpoint is asked for (CQ1), so the
   * learner is told then, not after waiting.
   */
  check(goal: Goal, kind: AssessmentKind, milestoneId: string | null, pledged: boolean): ConceptView[] {
    if (needsPledge(goal) && !pledged) throw new StateError("conflict", "Confirm you'll answer on your own before starting.");
    if (kind === "checkpoint" && (!milestoneId || !this.checkpointReady(goal, milestoneId))) {
      throw new StateError("conflict", "In strict mode, a checkpoint opens once every concept in its milestone is proficient.");
    }
    const concepts = this.pick(goal, kind, milestoneId);
    if (concepts.length === 0) throw new StateError("conflict", kind === "diagnostic" ? "There's nothing left to place out of." : "This milestone has nothing that can be tested yet.");
    return concepts;
  }

  /**
   * Write the questions (one model call per concept) and open the assessment. `prompt` (PX4, **Make a different one**
   * with **Same as last time**): each concept's problem writer's prompt from the check it replaces; a concept without
   * one is written fresh. A check's prompts are never edited.
   */
  async create(
    goal: Goal,
    kind: AssessmentKind,
    milestoneId: string | null,
    config: Config,
    onProgress: (p: AssessmentProgress) => void = () => {},
    signal?: AbortSignal,
    pledged = false,
    prompt: ChosenPrompt | null = null,
  ): Promise<AssessmentRow> {
    const { store } = this.#d;
    const concepts = this.check(goal, kind, milestoneId, pledged);

    const id = randomUUID();
    store.db.run(
      "INSERT INTO assessments (id, goal_id, kind, milestone_id, status, concept_ids, created_at, pledged_at) VALUES (?, ?, ?, ?, 'preparing', ?, ?, ?)",
      id, goal.id, kind, milestoneId, JSON.stringify(concepts.map((c) => c.id)), this.#now(), pledged ? this.#now() : null,
    );

    try {
      // Every step of writing it is recorded (PX2), and kept with it once it is open.
      const built = await withBuildRecord(async () => {
        let made = 0;
        let model: string | null = null;
        for (const [i, concept] of concepts.entries()) {
          if (signal?.aborted) throw new CancelledError();
          onProgress({ stage: "writing", concept: concept.title, done: i, total: concepts.length });
          const pack = packFor(concept, goal.id)!;
          if (pack.needsVerifier && !this.#d.verifier) continue;
          // Long items (writing, skill tasks) once; quick ones twice.
          const count = (pack.minutesPerItem ?? 5) >= 10 ? 1 : 2;
          const r = await withUsage({ goalId: goal.id }, () =>
            generateItems(
              pack,
              { streamer: this.#d.streamer, config, verifier: this.#d.verifier, art: this.#d.art, goal, sourceTexts: sourceTextsFor(store, concept.id), ...(signal ? { signal } : {}), ...(this.#d.resolve ? { resolve: this.#d.resolve } : {}) },
              // A check is always written with the app's instructions (PX5), never practice's changed ones.
              { use: "check", concept, count, difficulty: 2, avoid: store.items(concept.id).map((x) => String((x.body as { prompt?: string }).prompt ?? "")), maxRounds: 2, prompt: conceptPrompt(prompt, concept.id) },
            ),
          );
          model ??= r.model;
          for (const item of r.items) {
            const itemId = store.addItem(concept.id, pack.id, item.type, item, item.difficulty, r.model);
            store.db.run("UPDATE items SET assessment_id = ? WHERE id = ?", id, itemId);
            made++;
          }
        }
        return { made, model };
      });
      const { made, model } = built.value;
      const covered = new Set(this.itemIds(id).map((x) => store.item(x).conceptId)).size;
      if (made === 0 || covered * 2 < concepts.length) throw new Error("Couldn't write enough questions for this assessment. Try again in a moment.");
      // One open assessment of a kind (per milestone) at a time. The previous one is replaced only
      // now that this one is ready, and only if this one wasn't itself replaced meanwhile. One that has been
      // started is never replaced (PX4): its answers count, so it is kept and this one isn't opened.
      store.db.tx(() => {
        if (this.#startedOther(goal.id, kind, milestoneId, id)) throw new Error(KEPT_STARTED);
        const opened = store.db.run("UPDATE assessments SET status = 'open' WHERE id = ? AND status = 'preparing'", id).changes;
        if (opened === 0) throw new CancelledError("A newer assessment replaced this one.");
        store.db.run(
          "UPDATE assessments SET status = 'abandoned' WHERE goal_id = ? AND kind = ? AND COALESCE(milestone_id, '') = ? AND status IN ('preparing','open') AND id != ?",
          goal.id, kind, milestoneId ?? "", id,
        );
      });
      keepRecord(store.db, { kind: "checkpoint", goalId: goal.id, subject: id, assessmentId: id, model, steps: built.steps, how: prompt?.how ?? "fresh", fromRecordId: prompt?.fromRecordId ?? null });
      return this.get(id);
    } catch (err) {
      store.db.run("UPDATE assessments SET status = 'abandoned' WHERE id = ?", id);
      throw err;
    }
  }

  /** Is another check of this goal, kind and milestone, preparing or open, started: has any of its questions an answer? */
  #startedOther(goalId: string, kind: AssessmentKind, milestoneId: string | null, id: string): boolean {
    const row = this.#d.store.db.get(
      `SELECT 1 FROM attempts WHERE item_id IN (SELECT i.id FROM items i JOIN assessments a ON a.id = i.assessment_id
         WHERE a.goal_id = ? AND a.kind = ? AND COALESCE(a.milestone_id, '') = ? AND a.status IN ('preparing','open') AND a.id != ?) LIMIT 1`,
      goalId, kind, milestoneId ?? "", id,
    );
    return !!row;
  }

  /** Has any of its questions an answer (PX4: a check that has been started can't be made again). */
  answered(id: string): boolean {
    const row = this.#d.store.db.get("SELECT 1 FROM attempts WHERE item_id IN (SELECT id FROM items WHERE assessment_id = ?) LIMIT 1", id);
    return !!row;
  }

  abandon(id: string): AssessmentRow {
    const a = this.get(id);
    if (a.status === "open" || a.status === "preparing") this.#d.store.db.run("UPDATE assessments SET status = 'abandoned' WHERE id = ?", id);
    return this.get(id);
  }

  /** Item ids in this assessment, in order. */
  itemIds(id: string): string[] {
    return this.#d.store.db.all<{ id: string }>("SELECT id FROM items WHERE assessment_id = ? AND retired_at IS NULL ORDER BY created_at, rowid", id).map((r) => r.id);
  }

  /**
   * Score it: each question's answer, the latest given while it was open (unanswered counts as 0). Diagnostic: every concept
   * answered in full and scored ≥ 80% is placed out of, with its prerequisites. Checkpoint: ≥ 80%
   * overall passes the milestone.
   */
  finish(id: string): AssessmentRow {
    const { store } = this.#d;
    const a = this.get(id);
    if (a.status !== "open") throw new StateError("conflict", "This assessment isn't open.");
    return store.db.tx(() => {
      const goal = store.getGoal(a.goalId);
      const concepts = store.concepts(goal.id);
      const byId = new Map(concepts.map((c) => [c.id, c]));
      // One that couldn't be answered, its plugin being off or gone, isn't held against the learner.
      const items = this.itemIds(id).map((x) => store.item(x)).filter((it) => it.attempts.length > 0 || canBeAnswered(it.body));
      const results: ConceptResult[] = [];
      for (const conceptId of a.conceptIds) {
        const mine = items.filter((it) => it.conceptId === conceptId);
        if (mine.length === 0) continue;
        const scores = mine.map((it) => it.attempts.find((t) => t.kind === "answer")?.score ?? 0);
        results.push({
          conceptId,
          title: byId.get(conceptId)?.title ?? "",
          score: scores.reduce((s, x) => s + x, 0) / scores.length,
          answered: mine.filter((it) => it.attempts.some((t) => t.kind === "answer")).length,
          total: mine.length,
        });
      }
      // Exam answers become evidence now (they were held back while the assessment was open).
      for (const it of items) {
        const first = it.attempts.find((t) => t.kind === "answer");
        if (!first || it.attempts[0] !== first) continue;
        store.recordEvidence(it.conceptId, { kind: "assessment", score: first.score, grader: first.model ? "llm" : "deterministic", artifactRef: `item:${it.id}`, weight: itemWeight(it.type) });
      }
      const all = items.map((it) => it.attempts.find((t) => t.kind === "answer")?.score ?? 0);
      const score = all.length ? all.reduce((s, x) => s + x, 0) / all.length : 0;
      const placed = new Set<string>();
      let passed = false;
      const now = this.#now();

      if (a.kind === "diagnostic") {
        const addWithPrereqs = (cid: string) => {
          if (placed.has(cid)) return;
          placed.add(cid);
          for (const p of byId.get(cid)?.prereqs ?? []) addWithPrereqs(p);
        };
        for (const r of results) if (r.answered === r.total && r.score >= PASS) addWithPrereqs(r.conceptId);
        for (const cid of placed) store.db.run("UPDATE concepts SET placed_at = COALESCE(placed_at, ?) WHERE id = ?", now, cid);
        // A milestone whose every concept is placed, proficient or mastered counts as passed (skipping ahead, §10).
        const after = new Map(store.concepts(goal.id).map((c) => [c.id, c]));
        for (const m of store.milestones(goal.id)) {
          // Optional concepts don't hold a milestone back, but one needs something required to pass.
          const required = m.conceptIds.filter((c) => !after.get(c)?.optional);
          if (!m.passedAt && required.length && required.every((c) => atLeastProficient(after.get(c)?.status ?? "locked"))) {
            store.db.run("UPDATE milestones SET passed_at = ? WHERE id = ?", now, m.id);
          }
        }
        store.addJournal(goal.id, "assessment", `Starting-point check: ${Math.round(score * 100)}%; placed out of ${placed.size} concept${placed.size === 1 ? "" : "s"}.`);
      } else {
        passed = score >= PASS;
        if (passed) store.db.run("UPDATE milestones SET passed_at = COALESCE(passed_at, ?) WHERE id = ?", now, a.milestoneId);
        const m = store.milestones(goal.id).find((x) => x.id === a.milestoneId);
        store.addJournal(goal.id, "assessment", `Checkpoint "${m?.title ?? ""}": ${Math.round(score * 100)}% — ${passed ? "passed" : "not passed yet"}.`);
      }

      const result: AssessmentResult = { concepts: results, placed: [...placed], passed };
      store.db.run("UPDATE assessments SET status = 'done', result = ?, score = ?, finished_at = ? WHERE id = ?", JSON.stringify(result), score, now, id);
      return this.get(id);
    });
  }
}
