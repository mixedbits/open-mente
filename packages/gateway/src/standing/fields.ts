import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Config } from "../config.ts";
import type { ModelTarget, Streamer } from "../models/runtime.ts";
import { jsonCall } from "../session/llm.ts";
import { withUsage } from "../usage/scope.ts";
import type { Store } from "../state/store.ts";
import { SHOWN_CONCEPTS } from "../state/store.ts";
import { FIELDS, ladder, ladderFor, type Field } from "./ladders.ts";
import { placeProven } from "./next.ts";
import { groupBy, lowestWritten, needsRematch, sortedConcepts, toWrite, type SortedConcept } from "./stages.ts";
import { text as lenientText } from "../lenient.ts";

/**
 * Fields, subfields and rung syllabi (K1, DESIGN §13a). Three model jobs, each run once per thing:
 * 1. sort a goal's concepts into field → subfield (reusing subfields that exist);
 * 2. write a new subfield's rung syllabi (capability statement + entries per rung, from real curricula);
 * 3. map concepts onto syllabus entries.
 * Everything else (which rung you hold, K2) is computed by code from these facts and mastery.
 */

export interface FieldsDeps {
  store: Store;
  streamer: Streamer;
  config: () => Promise<Config>;
  resolve?: (ref: string, config: Config) => Promise<ModelTarget>;
  /** Where a failed run is reported (the gateway log). */
  log?: (message: string) => void;
  /** After each run, finished or not: rewrite STANDING.md. */
  onDone?: () => Promise<void>;
}

interface ConceptRow {
  id: string;
  goal_id: string;
  title: string;
  kind: "knowledge" | "skill";
  mastery_criteria: string;
}

const ClassifySchema = z.object({
  concepts: z.array(
    z.object({
      i: z.coerce.number().int().min(1),
      field: z.string().trim(),
      subfield: lenientText(60, 2),
    }),
  ),
});

/** Shorten an over-long syllabus entry at a word boundary rather than lose the whole syllabus over it. */
const entryText = (t: string) => {
  if (t.length <= 160) return t;
  const cut = [...t].slice(0, 159).join(""); // whole characters, not UTF-16 halves
  const atWord = cut.replace(/\s+\S*$/, "");
  return `${atWord.length >= 80 ? atWord : cut}…`;
};

const SyllabusSchema = z.object({
  rungs: z.array(
    z.object({
      rung: z.coerce.number().int().min(1),
      capability: lenientText(300, 10),
      entries: z.array(z.string().trim().min(2).max(2000).transform(entryText)).min(1).max(10),
    }),
  ),
});

const MapSchema = z.object({
  matches: z.array(
    z.object({
      concept: z.coerce.number().int().min(1),
      full: z.array(z.coerce.number().int()).default([]).transform((e) => e.slice(0, 12)),
      part: z.array(z.coerce.number().int()).default([]).transform((e) => e.slice(0, 12)),
    }),
  ),
});

const CLASSIFY_SYSTEM = `You sort a learner's study concepts into fields and subfields for OpenMente, a personal tutor.

Fields (use exactly one of these names): ${FIELDS.join(", ")}.
A subfield is a recognised area of study within the field, as a university department or a standard curriculum would name it ("Topology", "Linear algebra", "Organic chemistry", "Spanish", "Piano", "Web development", "Public speaking"). Not a single topic ("Compactness"), not the whole field.

Rules:
- Reuse an existing subfield when it fits, spelled exactly as given. Create a new one only when none fits.
- Concepts of one coherent goal usually share one or two subfields.
- Languages: the subfield is the language. Music: the instrument, or "Music theory". Practical skills with no academic field (public speaking, cooking) go under General.

Return ONLY a JSON object in a \`\`\`json code block: { "concepts": [ { "i": 1, "field": "Mathematics", "subfield": "Topology" }, ... ] }, one entry per concept.`;

const SYLLABUS_SYSTEM = `You write rung syllabi for OpenMente, a personal tutor that describes a learner's standing in a subfield on a ladder people recognise.

For each rung, write:
- "capability": one sentence on what someone at this rung can do in the subfield, concrete enough to check ("could follow a first graduate course in topology").
- "entries": the concepts and capabilities this rung adds beyond the rungs below (3–8 short items, each under 120 characters), anchored to real curricula: standard textbooks, university syllabi, exam specifications, CEFR descriptors, graded-exam requirements. Name things as a syllabus would ("Compactness and the Heine–Borel theorem").

Rules:
- Entries are cumulative: a rung's entries are what it adds; holding a rung means the rungs below too.
- When the subfield isn't normally studied at a rung (no high-school topology), give that rung the prerequisites a strong student at that level would have for the subfield, and say so in the capability.
- Be accurate and standard; no invented requirements.
- On an academic ladder, from the graduate-student rung up, one entry of each such rung is about the literature itself: finding, reading and critically assessing the subfield's research sources (who wrote it, how claims are supported, what is left out).

Return ONLY a JSON object in a \`\`\`json code block: { "rungs": [ { "rung": 1, "capability": "...", "entries": ["...", "..."] }, ... ] }, one object per rung, in order.`;

const MAP_SYSTEM = `You match a learner's study concepts to the entries of a subfield syllabus for OpenMente, a personal tutor.

For each concept, list the entries it teaches:
- "full": mastering the concept (as its mastery criteria describe) means having the whole entry.
- "part": the concept is a substantial part of the entry but not all of it ("Implicit differentiation" is part of "Implicit differentiation and related rates"; "Critical points and finding maxima and minima" is part of "Curve sketching and optimisation").

Match on what the concept teaches, at any rung; most concepts teach at least one entry. Be honest about full vs part: standing is computed from it. A concept that only uses an entry as a tool doesn't teach it.

Return ONLY a JSON object in a \`\`\`json code block: { "matches": [ { "concept": 1, "full": [3], "part": [7, 8] }, ... ] }, one object per concept (lists may be empty).`;

export interface Pending {
  /** Concepts of approved roadmaps with no subfield yet. */
  untagged: number;
  /** Subfields with no syllabus yet, or none yet for where the learner's ladder starts (D132). */
  noSyllabus: number;
  /** Tagged concepts not yet matched to their subfield's syllabus, or not to where the learner's ladder starts. */
  unmapped: number;
}

/** What a run is doing for a subject (or, before there is one, for a goal's concepts). */
export type SetUpStep = "placing" | "writing" | "matching";

export interface PrepareState {
  running: boolean;
  error: string | null;
  finishedAt: string | null;
  /** What is being worked on: a subject, or the goal whose concepts are being placed in subjects (no id). */
  now: { subfieldId: string | null; name: string; step: SetUpStep } | null;
  /** Subjects asked for that are still to come, by id. */
  waiting: string[];
  /** How far the run is: subjects (and goals whose concepts are placed first) done, of how many. */
  done: number;
  total: number;
  /** Subjects whose last try failed, and why. */
  failed: Record<string, string>;
}

/** A run that was asked for. `subfieldId`: one subject of this learner; null: all of theirs. No learner: after a roadmap is approved. */
interface SetUpRequest {
  learnerId: string | null;
  subfieldId: string | null;
}
const sameRequest = (a: SetUpRequest) => (b: SetUpRequest) => a.learnerId === b.learnerId && a.subfieldId === b.subfieldId;

const IDLE = { running: false, now: null, waiting: [], done: 0, total: 0 };

export class Fields {
  readonly #deps: FieldsDeps;
  #running: Promise<void> | null = null;
  /** Asked for and not begun. */
  #todo: SetUpRequest[] = [];
  #state: PrepareState = { ...IDLE, error: null, finishedAt: null, failed: {} };

  constructor(deps: FieldsDeps) {
    this.#deps = deps;
  }

  get state(): PrepareState {
    const waiting = this.#todo.flatMap((r) => r.subfieldId ?? []);
    return { ...this.#state, waiting: [...new Set([...this.#state.waiting, ...waiting])] };
  }

  /** What is still to sort for the learner being shown (the sorting itself runs for everyone: ladders are shared). */
  pending(): Pending {
    const db = this.#deps.store.db;
    const shown = this.#shownConcepts();
    return {
      untagged: db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM concepts WHERE subfield_id IS NULL AND id IN ${SHOWN_CONCEPTS}`)!.n,
      noSyllabus: toWrite(shown, lowestWritten(db)).size,
      unmapped: shown.filter((c) => c.matchedFrom === null || needsRematch(c)).length,
    };
  }

  /** The shown learner's subjects that aren't set up, each with the model calls it takes (for its estimate): one to write its topics, one for each set of concepts to match. */
  toSetUp(): Map<string, number> {
    const shown = this.#shownConcepts();
    const calls = new Map<string, number>();
    const add = (id: string, n: number) => calls.set(id, (calls.get(id) ?? 0) + n);
    for (const id of toWrite(shown, lowestWritten(this.#deps.store.db)).keys()) add(id, 1);
    const toMatch = shown.filter((c) => c.matchedFrom === null || needsRematch(c));
    for (const [id, concepts] of groupBy(toMatch, (c) => c.subfieldId)) add(id, groupBy(concepts, (c) => `${c.goalId} ${c.matchedFrom}`).size);
    return calls;
  }

  #shownConcepts(): SortedConcept[] {
    const { store } = this.#deps;
    const shown = store.currentLearner()?.id;
    return sortedConcepts(store.db).filter((c) => c.learnerId === shown);
  }

  /**
   * Do what is pending, one job at a time; what is asked for during a run is done after it, in the same run.
   * `askedBy`: the learner who pressed "Set up all", whose earlier subfields are also brought down to where their
   * ladder starts (D132); with `subfieldId`, "Set up" on that one subject, and nothing else is done. A run nobody
   * asked for (after a roadmap is approved) leaves earlier subfields, as its cost wasn't shown.
   */
  prepare(askedBy?: string, subfieldId?: string): Promise<void> {
    const request = { learnerId: askedBy ?? null, subfieldId: subfieldId ?? null };
    if (subfieldId) this.#forget(subfieldId);
    if (!this.#todo.some(sameRequest(request))) this.#todo.push(request);
    this.#running ??= this.#runAll();
    return this.#running;
  }

  #forget(subfieldId: string): void {
    const { [subfieldId]: _tried, ...failed } = this.#state.failed;
    this.#state = { ...this.#state, failed };
  }

  async #runAll(): Promise<void> {
    this.#state = { ...this.#state, running: true, error: null, done: 0, total: 0 };
    let error: string | null = null;
    for (let next = this.#todo.shift(); next; next = this.#todo.shift()) {
      try {
        await this.#setUp(next);
      } catch (err) {
        // The learner is shown it, and can ask again. What was asked for after it is still done.
        error = (err as Error).message;
        this.#deps.log?.(`standing: setting up stopped: ${error}`);
      }
    }
    this.#state = { ...this.#state, ...IDLE, error, finishedAt: new Date().toISOString() };
    this.#running = null;
    await this.#deps.onDone?.().catch((err: unknown) => this.#deps.log?.(`standing: ${(err as Error).message}`));
  }

  async #setUp(request: SetUpRequest): Promise<void> {
    const db = this.#deps.store.db;
    const goals = request.subfieldId ? [] : db.all<{ goal_id: string }>("SELECT DISTINCT goal_id FROM concepts WHERE subfield_id IS NULL ORDER BY goal_id");
    this.#state = { ...this.#state, total: this.#state.total + goals.length };
    for (const g of goals) {
      this.#at(null, this.#deps.store.getGoal(g.goal_id).statement, "placing");
      await this.classifyGoal(g.goal_id);
      this.#oneDone();
    }
    const subjects = [...new Set(this.#due(request).map((c) => c.subfieldId))];
    this.#state = { ...this.#state, total: this.#state.total + subjects.length, waiting: subjects };
    let failure: unknown = null;
    for (const id of subjects) {
      this.#state = { ...this.#state, waiting: this.#state.waiting.filter((w) => w !== id) };
      // One that fails doesn't hold up the others.
      await this.#setUpSubject(id, request).catch((err: unknown) => (failure = err));
      this.#oneDone();
    }
    if (failure) throw failure;
  }

  /** The concepts a request is about that aren't matched to their subject's topics yet, or not down to where their learner's ladder starts. */
  #due({ learnerId, subfieldId }: SetUpRequest): SortedConcept[] {
    const all = sortedConcepts(this.#deps.store.db);
    // New concepts of every learner; those matched before, only of a learner who asked.
    if (!subfieldId) return all.filter((c) => c.matchedFrom === null || (needsRematch(c) && c.learnerId === learnerId));
    return all.filter((c) => c.subfieldId === subfieldId && c.learnerId === learnerId && (c.matchedFrom === null || needsRematch(c)));
  }

  async #setUpSubject(id: string, request: SetUpRequest): Promise<void> {
    const { store } = this.#deps;
    const name = store.db.get<{ name: string }>("SELECT name FROM subfields WHERE id = ?", id)?.name ?? "";
    const due = () => this.#due(request).filter((c) => c.subfieldId === id);
    try {
      const from = toWrite(due(), lowestWritten(store.db)).get(id);
      if (from !== undefined) {
        this.#at(id, name, "writing");
        await this.writeSyllabus(id, from);
      }
      this.#at(id, name, "matching");
      const mapped = await this.mapConcepts(id, due());
      // Now that they're on the syllabus: newly mapped concepts that other goals have already proven are placed out (K5).
      placeProven(store, id, mapped);
      this.#forget(id);
    } catch (err) {
      this.#state = { ...this.#state, failed: { ...this.#state.failed, [id]: (err as Error).message } };
      throw err;
    }
  }

  #at(subfieldId: string | null, name: string, step: SetUpStep): void {
    this.#state = { ...this.#state, now: { subfieldId, name, step } };
  }

  #oneDone(): void {
    this.#state = { ...this.#state, done: this.#state.done + 1 };
  }

  /** Job 1: field and subfield for each of a goal's untagged concepts. */
  async classifyGoal(goalId: string): Promise<void> {
    const { store } = this.#deps;
    const db = store.db;
    const goal = store.getGoal(goalId);
    const concepts = db.all<ConceptRow>(
      "SELECT id, goal_id, title, kind, mastery_criteria FROM concepts WHERE goal_id = ? AND subfield_id IS NULL ORDER BY position",
      goalId,
    );
    if (!concepts.length) return;
    const existing = db.all<{ field: string; name: string }>("SELECT field, name FROM subfields ORDER BY field, name");
    const user = [
      `Goal: ${goal.statement}`,
      existing.length
        ? `Existing subfields:\n${existing.map((s) => `- ${s.field} → ${s.name}`).join("\n")}`
        : "Existing subfields: none yet.",
      `Concepts:\n${concepts.map((c, i) => `${i + 1}. ${c.title} (${c.kind}) — ${c.mastery_criteria.slice(0, 200)}`).join("\n")}`,
      "Reply with the JSON only.",
    ].join("\n\n");
    const { value } = await this.#call("planner", CLASSIFY_SYSTEM, user, ClassifySchema, goalId);

    const answer = new Map<number, { field: Field; subfield: string }>();
    for (const a of value.concepts) {
      if (a.i > concepts.length) continue;
      const field = FIELDS.find((f) => f.toLowerCase() === a.field.toLowerCase()) ?? "General";
      answer.set(a.i, { field, subfield: a.subfield.replace(/\s+/g, " ") });
    }
    // Concepts the model skipped go with the goal's most common subfield (or General → the goal).
    const counts = new Map<string, { field: Field; subfield: string; n: number }>();
    for (const a of answer.values()) {
      const k = `${a.field}\u0000${a.subfield.toLowerCase()}`;
      counts.set(k, { ...a, n: (counts.get(k)?.n ?? 0) + 1 });
    }
    const commonest = [...counts.values()].sort((a, b) => b.n - a.n)[0] ?? { field: "General" as Field, subfield: goal.statement.slice(0, 60) };

    db.tx(() => {
      const kindsOf = new Map<string, ("knowledge" | "skill")[]>();
      concepts.forEach((c, i) => {
        const a = answer.get(i + 1) ?? commonest;
        const k = `${a.field}\u0000${a.subfield.toLowerCase()}`;
        kindsOf.set(k, [...(kindsOf.get(k) ?? []), c.kind]);
      });
      concepts.forEach((c, i) => {
        const a = answer.get(i + 1) ?? commonest;
        // The roadmap may have been rebuilt (or the goal deleted) while the model was answering.
        if (!db.get("SELECT 1 FROM concepts WHERE id = ?", c.id)) return;
        const id = this.#subfield(a.field, a.subfield, kindsOf.get(`${a.field}\u0000${a.subfield.toLowerCase()}`) ?? [], goal.kind === "skill");
        db.run("UPDATE concepts SET subfield_id = ?, syllabus_mapped_at = NULL WHERE id = ?", id, c.id);
      });
    });
  }

  #subfield(field: Field, name: string, kinds: ("knowledge" | "skill")[], skillGoal: boolean): string {
    const db = this.#deps.store.db;
    // Compared in JS: SQLite's NOCASE only folds ASCII ("Álgebra" vs "álgebra").
    const found = db.all<{ id: string; name: string }>("SELECT id, name FROM subfields WHERE field = ?", field).find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (found) return found.id;
    const id = randomUUID();
    db.run(
      "INSERT INTO subfields (id, field, name, ladder, created_at) VALUES (?, ?, ?, ?, ?)",
      id,
      field,
      name,
      ladderFor(field, kinds, skillGoal),
      new Date().toISOString(),
    );
    return id;
  }

  /** Job 2: a subfield's rung syllabi, each written once: from rung `from` up to the first one already written (all of them, in a new subfield). */
  async writeSyllabus(subfieldId: string, from: number): Promise<void> {
    const db = this.#deps.store.db;
    const s = db.get<{ field: string; name: string; ladder: string }>("SELECT field, name, ladder FROM subfields WHERE id = ?", subfieldId);
    if (!s) return;
    const l = ladder(s.ladder);
    const written = lowestWritten(db).get(subfieldId);
    const rungs = l.rungs.slice(from, written);
    if (!rungs.length) return;
    const above = db.all<{ text: string }>("SELECT text FROM syllabus_entries WHERE subfield_id = ? AND rung = ? ORDER BY position", subfieldId, written ?? -1);
    const user = [
      `Field: ${s.field}`,
      `Subfield: ${s.name}`,
      `Ladder (${l.name}), lowest rung first:\n${rungs.map((r, i) => `${i + 1}. ${r.name} — ${r.meaning}`).join("\n")}`,
      ...(written === undefined ? [] : [`The rungs above these are written already and stay as they are. The next one up, ${l.rungs[written]!.name}, lists the following; don't repeat any of it:\n${above.map((e) => `- ${e.text}`).join("\n")}`]),
      `Write ${rungs.length} rungs. Reply with the JSON only.`,
    ].join("\n\n");
    const { value, model } = await this.#call("planner", SYLLABUS_SYSTEM, user, SyllabusSchema, null, (v) =>
      v.rungs.length === rungs.length && v.rungs.every((r, i) => r.rung === i + 1)
        ? null
        : `Give exactly ${rungs.length} rungs, numbered 1 to ${rungs.length} in order.`,
    );
    db.tx(() => {
      if (lowestWritten(db).get(subfieldId) !== written) return;
      value.rungs.forEach((r, i) => {
        const rung = from + i;
        db.run("INSERT INTO rungs (subfield_id, rung, capability, model) VALUES (?, ?, ?, ?)", subfieldId, rung, r.capability, model);
        r.entries.forEach((text, p) =>
          db.run("INSERT INTO syllabus_entries (subfield_id, rung, position, text) VALUES (?, ?, ?, ?)", subfieldId, rung, p, text),
        );
      });
      // In a new subfield, any earlier matches were against nothing: every concept gets mapped.
      if (written === undefined) db.run("UPDATE concepts SET syllabus_mapped_at = NULL WHERE subfield_id = ?", subfieldId);
    });
  }

  /**
   * Job 3: match concepts of the subfield to its syllabus entries, from where each one's learner starts. One
   * matched before keeps its matches, and is matched only to the rungs below them (D132).
   * Returns the concepts matched for the first time.
   */
  async mapConcepts(subfieldId: string, due: readonly SortedConcept[]): Promise<string[]> {
    const db = this.#deps.store.db;
    const s = db.get<{ field: string; name: string; ladder: string }>("SELECT field, name, ladder FROM subfields WHERE id = ?", subfieldId);
    if (!s) return [];
    const syllabus = db.all<{ id: number; rung: number; text: string }>(
      "SELECT id, rung, text FROM syllabus_entries WHERE subfield_id = ? ORDER BY rung, position",
      subfieldId,
    );
    if (!syllabus.length) return [];
    const l = ladder(s.ladder);
    // Batches never span goals, so each call is charged to the goal it served. (A goal has one learner, so one start.)
    const batches: SortedConcept[][] = [];
    for (const group of groupBy(due, (c) => `${c.goalId} ${c.matchedFrom}`).values()) {
      for (let i = 0; i < group.length; i += 30) batches.push(group.slice(i, i + 30));
    }
    const firstMatched: string[] = [];
    for (const group of batches) {
      const { start, matchedFrom } = group[0]!;
      const entries = syllabus.filter((e) => e.rung >= start && (matchedFrom === null || e.rung < matchedFrom));
      const batch = group.flatMap((c) => db.get<ConceptRow>("SELECT id, goal_id, title, kind, mastery_criteria FROM concepts WHERE id = ? AND subfield_id = ?", c.id, subfieldId) ?? []);
      if (!entries.length || !batch.length) continue;
      const user = [
        `Subfield: ${s.field} → ${s.name}`,
        `Syllabus entries:\n${entries.map((e, i) => `${i + 1}. [${l.rungs[e.rung]?.name ?? e.rung}] ${e.text}`).join("\n")}`,
        `Concepts:\n${batch.map((c, i) => `${i + 1}. ${c.title} — mastery means: ${c.mastery_criteria.slice(0, 300)}`).join("\n")}`,
        "Reply with the JSON only.",
      ].join("\n\n");
      const { value } = await this.#call("planner", MAP_SYSTEM, user, MapSchema, batch[0]!.goal_id);
      const now = new Date().toISOString();
      db.tx(() => {
        if (matchedFrom === null) {
          for (const c of batch) db.run("DELETE FROM syllabus_matches WHERE concept_id = ?", c.id);
        }
        for (const m of value.matches) {
          const c = batch[m.concept - 1];
          if (!c) continue;
          const coverage = new Map<number, "full" | "part">();
          for (const e of m.part) coverage.set(e, "part");
          for (const e of m.full) coverage.set(e, "full"); // listed as both: full wins
          for (const [e, cov] of coverage) {
            const entry = entries[e - 1];
            // Only concepts that still exist: a rebuilt roadmap deletes them while the model answers.
            if (entry) {
              db.run(
                "INSERT OR IGNORE INTO syllabus_matches (entry_id, concept_id, coverage) SELECT ?, id, ? FROM concepts WHERE id = ?",
                entry.id,
                cov,
                c.id,
              );
            }
          }
        }
        for (const c of batch) db.run("UPDATE concepts SET syllabus_mapped_at = ?, syllabus_mapped_from = ? WHERE id = ?", now, Math.max(start, syllabus[0]!.rung), c.id);
      });
      if (matchedFrom === null) firstMatched.push(...batch.map((c) => c.id));
    }
    return firstMatched;
  }

  async #call<S extends z.ZodType>(
    role: "planner",
    system: string,
    user: string,
    schema: S,
    goalId: string | null,
    check?: (v: z.infer<S>) => string | null,
  ): Promise<{ value: z.infer<S>; model: string }> {
    const config = await this.#deps.config();
    const deps = { streamer: this.#deps.streamer, config, ...(this.#deps.resolve ? { resolve: this.#deps.resolve } : {}) };
    const checked = check ? schema.superRefine((v, ctx) => {
      const problem = check(v as z.infer<S>);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }) : schema;
    return withUsage({ feature: "fields", ...(goalId ? { goalId } : {}) }, () =>
      jsonCall(deps, role, "standing", system, user, checked as unknown as S, { maxTokens: 12_000 }),
    );
  }
}
