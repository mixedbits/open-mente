import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Config } from "../config.ts";
import { recordCodeStep, withBuildRecord, withMainStep, withStepLabel, withTemplate } from "../models/build-record.ts";
import { UNREADABLE_AFTER_EDIT, type ChosenPrompt, type PromptPair } from "../models/chosen-prompt.ts";
import { ModelCallError, type ModelTarget, type Streamer } from "../models/runtime.ts";
import { constantSystem, type PromptOverrides } from "../prompts/overrides.ts";
import { jsonCall, UnreadableReplyError } from "../session/llm.ts";
import { withUsage } from "../usage/scope.ts";
import { keepRecord } from "../state/build-records.ts";
import type { Db } from "../state/db.ts";
import { StateError, type Store } from "../state/store.ts";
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

export const SYLLABUS_SYSTEM = `You write rung syllabi for OpenMente, a personal tutor that describes a learner's standing in a subfield on a ladder people recognise.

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

/** The setting up, as one learner may see it: nothing of another learner's is in it. */
export interface PrepareState {
  running: boolean;
  /** Why something of theirs isn't done, after a try. */
  error: string | null;
  /** What is being worked on: a subject, or the goal whose concepts are being placed in subjects (no id). Null while theirs waits. */
  now: { subfieldId: string | null; name: string; step: SetUpStep } | null;
  /** Subjects still to come, by id. */
  waiting: string[];
  /** How far the run is: subjects (and goals whose concepts are placed first) done, of how many. */
  done: number;
  total: number;
  /** Subjects whose last try failed, and why. */
  failed: Record<string, string>;
}

/** Whose concepts a job is for: new ones of everyone (after a roadmap is approved), or all that isn't done of those who pressed the button. */
interface Ask {
  everyone: boolean;
  pressedBy: ReadonlySet<string>;
}

/** One thing to do: place a goal's concepts in subjects, or set up a subject. */
interface Job extends Ask {
  kind: "goal" | "subject";
  id: string;
  name: string;
  /** The learners who see it on their page. */
  learners: ReadonlySet<string>;
  /** A subject's syllabus prompt chosen by whoever asked for this job (PX4): used by this job only, and gone with it. */
  prompt?: ChosenPrompt;
}

interface Failure {
  message: string;
  learners: ReadonlySet<string>;
}

const union = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>): ReadonlySet<T> => new Set([...a, ...b]);

/** Matched before, a concept is only matched again for a learner who asked, and so was shown the cost (D132). */
function isDue(c: SortedConcept, ask: Ask): boolean {
  if (ask.pressedBy.has(c.learnerId)) return c.matchedFrom === null || needsRematch(c);
  return ask.everyone && c.matchedFrom === null;
}

/** Concepts matched to a syllabus in one call, at most. */
const MATCH_BATCH = 30;

/** The levels a syllabus prompt writes (PX4): from rung `from` up to the first written already (none: to the top). */
export function rungsKey(from: number, written: number | undefined): string {
  return `${from}-${written ?? "top"}`;
}

/** What writing a subject's levels from rung `from` asks for: how many, which, and its request; null when none is left to write. */
function syllabusRequest(db: Db, subfieldId: string, from: number): { count: number; rungs: string; user: string } | null {
  const s = db.get<{ field: string; name: string; ladder: string }>("SELECT field, name, ladder FROM subfields WHERE id = ?", subfieldId);
  if (!s) return null;
  const l = ladder(s.ladder);
  const written = lowestWritten(db).get(subfieldId);
  const rungs = l.rungs.slice(from, written);
  if (!rungs.length) return null;
  const above = db.all<{ text: string }>("SELECT text FROM syllabus_entries WHERE subfield_id = ? AND rung = ? ORDER BY position", subfieldId, written ?? -1);
  const user = [
    `Field: ${s.field}`,
    `Subfield: ${s.name}`,
    `Ladder (${l.name}), lowest rung first:\n${rungs.map((r, i) => `${i + 1}. ${r.name} — ${r.meaning}`).join("\n")}`,
    ...(written === undefined ? [] : [`The rungs above these are written already and stay as they are. The next one up, ${l.rungs[written]!.name}, lists the following; don't repeat any of it:\n${above.map((e) => `- ${e.text}`).join("\n")}`]),
    `Write ${rungs.length} rungs. Reply with the JSON only.`,
  ].join("\n\n");
  return { count: rungs.length, rungs: rungsKey(from, written), user };
}

/** The instructions a fresh syllabus sends (PX5): the app's, or the ones changed in Settings. */
function syllabusSystem(overrides: PromptOverrides | undefined) {
  return constantSystem("syllabus", SYLLABUS_SYSTEM, overrides);
}

/**
 * The prompt **Set up** would write a subject's levels with now, for the learner shown (PX4), made without calling a
 * model, with the levels it writes; null when none of theirs is left to write. Its instructions are those in use
 * (`overrides`, PX5).
 */
export function freshSyllabusPrompt(store: Store, subfieldId: string, overrides: PromptOverrides | undefined): { prompt: PromptPair; rungs: string } | null {
  const shown = store.currentLearner()?.id;
  const concepts = sortedConcepts(store.db).filter((c) => c.learnerId === shown && c.subfieldId === subfieldId);
  const from = toWrite(concepts, lowestWritten(store.db)).get(subfieldId);
  if (from === undefined) return null;
  const request = syllabusRequest(store.db, subfieldId, from);
  if (!request) return null;
  return { prompt: { system: syllabusSystem(overrides).system, user: request.user }, rungs: request.rungs };
}

/** Why a prompt chosen for a subject can't be taken: it is being set up now (PX4). */
const SETTING_UP_NOW = "A build of this is under way: try again when it's done.";

export class Fields {
  readonly #deps: FieldsDeps;
  #running: Promise<void> | null = null;
  #waiting: Job[] = [];
  #now: { job: Job; step: SetUpStep } | null = null;
  /** Done in this run. */
  #finished: Job[] = [];
  /** For each learner, how many were done in this run before they had something in it (so as not to count those). */
  readonly #finishedBefore = new Map<string, number>();
  /** The last try of each goal or subject, by id, where it failed. */
  readonly #failures = new Map<string, Failure>();

  constructor(deps: FieldsDeps) {
    this.#deps = deps;
  }

  /** How the setting up goes, for the learner being shown. */
  get state(): PrepareState {
    const learner = this.#deps.store.currentLearner()?.id ?? "";
    const theirs = (j: { learners: ReadonlySet<string> }) => j.learners.has(learner);
    const waiting = this.#waiting.filter(theirs);
    const now = this.#now && theirs(this.#now.job) ? this.#now : null;
    const running = now !== null || waiting.length > 0;
    const done = running ? this.#finished.slice(this.#finishedBefore.get(learner) ?? 0).filter(theirs).length : 0;

    const stillToDo = new Set([...this.toSetUp().keys(), ...this.unplacedGoals()]);
    const failures = [...this.#failures].filter(([id, f]) => theirs(f) && stillToDo.has(id));
    return {
      running,
      error: failures[0]?.[1].message ?? null,
      now: now && { subfieldId: now.job.kind === "subject" ? now.job.id : null, name: now.job.name, step: now.step },
      waiting: waiting.filter((j) => j.kind === "subject").map((j) => j.id),
      done,
      total: done + waiting.length + (now ? 1 : 0),
      failed: Object.fromEntries(failures.map(([id, f]) => [id, f.message])),
    };
  }

  /** The shown learner's goals with concepts that are in no subject yet. */
  unplacedGoals(): string[] {
    return this.#deps.store.db
      .all<{ goal_id: string }>(`SELECT DISTINCT goal_id FROM concepts WHERE subfield_id IS NULL AND id IN ${SHOWN_CONCEPTS}`)
      .map((r) => r.goal_id);
  }

  /** What is still to do for the learner being shown. */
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
    for (const [id, concepts] of groupBy(toMatch, (c) => c.subfieldId)) {
      for (const group of groupBy(concepts, (c) => `${c.goalId} ${c.matchedFrom}`).values()) add(id, Math.ceil(group.length / MATCH_BATCH));
    }
    return calls;
  }

  #shownConcepts(): SortedConcept[] {
    const { store } = this.#deps;
    const shown = store.currentLearner()?.id;
    return sortedConcepts(store.db).filter((c) => c.learnerId === shown);
  }

  /**
   * Do what is pending, one job at a time; what is asked for during a run is done in the same run.
   * `pressedBy`: the learner who pressed "Set up all", for everything of theirs, down to where their ladder starts
   * (D132); with `subfieldId`, "Set up" on that one subject, and nothing else is done. Without a learner (after a
   * roadmap is approved), every learner's new concepts are done, and subjects studied before are left as they are.
   * `prompt` (PX4): that one subject's syllabus prompt chosen, for this job only. A subject being set up now can't
   * take one: refused (thrown at once), not dropped.
   */
  prepare(pressedBy?: string, subfieldId?: string, prompt: ChosenPrompt | null = null): Promise<void> {
    if (prompt && subfieldId) this.#refuseWhileSettingUp(subfieldId);
    const ask: Ask = { everyone: !pressedBy, pressedBy: new Set(pressedBy ? [pressedBy] : []) };
    if (!subfieldId) this.#addGoals(ask);
    this.#addSubjects(ask, (c) => !subfieldId || c.subfieldId === subfieldId, subfieldId ? prompt : null);
    this.#running ??= this.#run();
    return this.#running;
  }

  #refuseWhileSettingUp(subfieldId: string): void {
    const now = this.#now?.job;
    if (now?.kind === "subject" && now.id === subfieldId) throw new StateError("conflict", SETTING_UP_NOW);
  }

  #addGoals(ask: Ask): void {
    const goals = this.#deps.store.db.all<{ id: string; statement: string; learner_id: string }>(
      "SELECT id, statement, learner_id FROM goals WHERE id IN (SELECT goal_id FROM concepts WHERE subfield_id IS NULL) ORDER BY id",
    );
    for (const g of goals) {
      if (ask.everyone || ask.pressedBy.has(g.learner_id)) this.#add({ ...ask, kind: "goal", id: g.id, name: g.statement, learners: new Set([g.learner_id]) });
    }
  }

  /** `prompt`: one subject's chosen prompt (PX4), with the job for that subject. */
  #addSubjects(ask: Ask, which: (c: SortedConcept) => boolean, prompt: ChosenPrompt | null = null): void {
    const db = this.#deps.store.db;
    const due = sortedConcepts(db).filter((c) => which(c) && isDue(c, ask));
    for (const [id, concepts] of groupBy(due, (c) => c.subfieldId)) {
      const { name } = db.get<{ name: string }>("SELECT name FROM subfields WHERE id = ?", id)!;
      const job: Job = { ...ask, kind: "subject", id, name, learners: new Set(concepts.map((c) => c.learnerId)) };
      if (prompt) job.prompt = prompt;
      this.#add(job);
    }
  }

  /**
   * Queue a job; one that waits already is done once, for both who asked. A job with a chosen prompt (PX4) is never
   * merged: it takes the place of one with a prompt for the same subject that waits, and goes ahead of one without,
   * so that its levels are written with its prompt and the other's only matches (or writes what is left, fresh).
   */
  #add(job: Job): void {
    for (const l of job.learners) {
      if (!this.#isIn(l)) this.#finishedBefore.set(l, this.#finished.length);
    }
    if (job.prompt) {
      this.#waiting = this.#waiting.filter((j) => !(j.id === job.id && j.prompt));
      const before = this.#waiting.findIndex((j) => j.id === job.id);
      if (before === -1) this.#waiting.push(job);
      else this.#waiting.splice(before, 0, job);
      return;
    }
    const same = this.#waiting.find((j) => j.id === job.id && !j.prompt);
    if (!same) {
      this.#waiting.push(job);
      return;
    }
    const both: Job = { ...same, everyone: same.everyone || job.everyone, pressedBy: union(same.pressedBy, job.pressedBy), learners: union(same.learners, job.learners) };
    this.#waiting = this.#waiting.map((j) => (j === same ? both : j));
  }

  #isIn(learner: string): boolean {
    return [...this.#waiting, ...(this.#now ? [this.#now.job] : [])].some((j) => j.learners.has(learner));
  }

  /** Goals first: their concepts may belong to subjects that wait. */
  #takeNext(): Job | undefined {
    const next = this.#waiting.find((j) => j.kind === "goal") ?? this.#waiting[0];
    this.#waiting = this.#waiting.filter((j) => j !== next);
    return next;
  }

  async #run(): Promise<void> {
    await null; // so that `#running` is set before this can end
    let failedInARow = 0;
    for (let job = this.#takeNext(); job; job = this.#takeNext()) {
      try {
        await (job.kind === "goal" ? this.#placeGoal(job) : this.#setUpSubject(job));
        this.#failures.delete(job.id);
        failedInARow = 0;
      } catch (err) {
        failedInARow++;
        this.#failed(job, err as Error);
        // One bad answer doesn't hold up the others; a model that can't be reached, or keeps answering badly, isn't paid to try them all.
        if (err instanceof ModelCallError || failedInARow >= 2) this.#dropAll(err as Error);
      }
      this.#now = null;
      this.#finished.push(job);
    }
    this.#finished = [];
    this.#finishedBefore.clear();
    this.#running = null;
    await this.#deps.onDone?.().catch((err: unknown) => this.#deps.log?.(`standing: ${(err as Error).message}`));
  }

  /** Asked for again while it was being tried, it has been: those who asked are told how it went. */
  #failed(job: Job, err: Error): void {
    // A job with its own prompt (PX4) is apart: its failure is not another's, nor another's its.
    const askedAgain = (j: Job) => j.id === job.id && !j.prompt && !job.prompt;
    const again = this.#waiting.filter(askedAgain);
    this.#waiting = this.#waiting.filter((j) => !askedAgain(j));
    this.#failures.set(job.id, { message: err.message, learners: again.reduce((all, j) => union(all, j.learners), job.learners) });
    this.#deps.log?.(`standing: setting up a ${job.kind} failed: ${err.message}`);
  }

  /** The run stops: everyone whose work waits is told why. */
  #dropAll(err: Error): void {
    const message = `Not tried: ${err.message}`;
    for (const j of this.#waiting) this.#failures.set(j.id, { message, learners: union(this.#failures.get(j.id)?.learners ?? new Set(), j.learners) });
    this.#waiting = [];
  }

  async #placeGoal(job: Job): Promise<void> {
    const unplaced = this.#deps.store.db.get("SELECT 1 FROM concepts WHERE goal_id = ? AND subfield_id IS NULL", job.id);
    if (!unplaced) return; // deleted, or done while this waited
    this.#now = { job, step: "placing" };
    await this.classifyGoal(job.id);
    this.#addSubjects(job, (c) => c.goalId === job.id);
  }

  async #setUpSubject(job: Job): Promise<void> {
    const { store } = this.#deps;
    const due = () => sortedConcepts(store.db).filter((c) => c.subfieldId === job.id && isDue(c, job));
    const from = toWrite(due(), lowestWritten(store.db)).get(job.id);
    if (from !== undefined) {
      this.#now = { job, step: "writing" };
      // A prompt chosen (PX4) is this job's own: it goes when the job does, however that ends.
      await this.writeSyllabus(job.id, from, job.prompt ?? null);
    }
    this.#now = { job, step: "matching" };
    const mapped = await this.mapConcepts(job.id, due());
    // Now that they're on the syllabus: newly mapped concepts that other goals have already proven are placed out (K5).
    placeProven(store, job.id, mapped);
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

  /**
   * Job 2: a subfield's rung syllabi, each written once: from rung `from` up to the first one already written (all of
   * them, in a new subfield). `chosen` (PX4): the prompt to write them with, in place of the one made now; only for the
   * levels it was chosen for. What comes back is checked as usual.
   */
  async writeSyllabus(subfieldId: string, from: number, chosen: ChosenPrompt | null = null): Promise<void> {
    const db = this.#deps.store.db;
    const written = lowestWritten(db).get(subfieldId);
    const request = syllabusRequest(db, subfieldId, from);
    if (!request) return;
    if (chosen && chosen.rungs !== request.rungs) throw new Error("The levels to write changed after the prompt was chosen: set it up again.");
    const fresh = syllabusSystem((await this.#deps.config()).prompts);
    const prompt = chosen ?? { system: fresh.system, user: request.user };
    const count = request.count;
    // A fresh syllabus's record says which instructions it was made from (PX5).
    const template = chosen ? null : fresh.template;
    // Every step of writing it is recorded (PX2), and kept with it once it is saved.
    const built = await withBuildRecord(async () => {
      const answer = await withStepLabel("Write the syllabus", () =>
        withMainStep(null, () =>
          withTemplate(template, prompt.system, () =>
            this.#call("planner", prompt.system, prompt.user, SyllabusSchema, null, (v) =>
              v.rungs.length === count && v.rungs.every((r, i) => r.rung === i + 1)
                ? null
                : `Give exactly ${count} rungs, numbered 1 to ${count} in order.`,
            ),
          ),
        ),
      );
      recordCodeStep("Check the levels", `${count} level${count === 1 ? "" : "s"}, numbered in order, as asked.`);
      return answer;
    }).catch((err: unknown) => {
      // After an edit to the prompt, an answer that couldn't be read says the edit may be why (PX4).
      if (chosen?.how === "edited" && err instanceof UnreadableReplyError) throw new Error(UNREADABLE_AFTER_EDIT.syllabus);
      throw err;
    });
    const { value, model } = built.value;
    const saved = db.tx(() => {
      if (lowestWritten(db).get(subfieldId) !== written) return false;
      value.rungs.forEach((r, i) => {
        const rung = from + i;
        db.run("INSERT INTO rungs (subfield_id, rung, capability, model) VALUES (?, ?, ?, ?)", subfieldId, rung, r.capability, model);
        r.entries.forEach((text, p) =>
          db.run("INSERT INTO syllabus_entries (subfield_id, rung, position, text) VALUES (?, ?, ?, ?)", subfieldId, rung, p, text),
        );
      });
      // In a new subfield, any earlier matches were against nothing: every concept gets mapped.
      if (written === undefined) db.run("UPDATE concepts SET syllabus_mapped_at = NULL WHERE subfield_id = ?", subfieldId);
      return true;
    });
    // A syllabus is every learner's: its record belongs to no goal.
    if (saved) keepRecord(db, { kind: "syllabus", goalId: null, subject: subfieldId, subfieldId, model, steps: built.steps, how: chosen?.how ?? "fresh", fromRecordId: chosen?.fromRecordId ?? null });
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
      for (let i = 0; i < group.length; i += MATCH_BATCH) batches.push(group.slice(i, i + MATCH_BATCH));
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
