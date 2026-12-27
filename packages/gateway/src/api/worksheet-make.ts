import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import { sourceTextsFor } from "../library/library.ts";
import { withBuildRecord } from "../models/build-record.ts";
import { conceptPrompt, UNREADABLE_AFTER_EDIT, type ChosenPrompt, type PromptPair } from "../models/chosen-prompt.ts";
import { ModelCallError, type Streamer } from "../models/runtime.ts";
import { generateItems, isUnreadable, practicePrompt, promptWithKept } from "../packs/generate.ts";
import { packFor } from "../packs/registry.ts";
import type { BaseItem, PackContext } from "../packs/types.ts";
import type { ArtLibrary } from "../art/library.ts";
import { keepRecord } from "../state/build-records.ts";
import type { Goal, Store, WorksheetRow } from "../state/store.ts";
import { VerifierError, type Verifier } from "../verify/verifier.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import type { PromptOverrides } from "../prompts/overrides.ts";
import { HttpError, readJsonBody } from "./http.ts";
import { modelErrorMessage, openEventStream, type EventStream, type PracticeContext } from "./practice-shared.ts";
import { shareOut, view, WORKSHEET_CONCEPTS_MAX, WORKSHEET_MAX, WRITE_AT_ONCE } from "./worksheet-shared.ts";

export const MakeSchema = z.strictObject({
  conceptIds: z.array(z.string().min(1).max(64)).min(1).max(WORKSHEET_CONCEPTS_MAX),
  count: z.number().int().min(3).max(WORKSHEET_MAX).default(10),
  title: z.string().trim().max(120).optional().nullable(),
  /** How the problems should be worded (WS8): names, places, what the learners know. */
  wording: z.string().trim().max(500).optional().nullable(),
});
export type MakeRequest = z.infer<typeof MakeSchema>;

type Concept = ReturnType<Store["concepts"]>[number];

/** A problem written for the worksheet, not stored yet. */
export interface WrittenProblem {
  conceptId: string;
  pack: string;
  item: BaseItem;
  model: string | null;
}

/** Every problem was turned down by the checker: nothing to keep. Its message is said to the learner as it is. */
export class NothingMadeError extends Error {
  constructor() {
    super("No problems could be made for this worksheet just now. Try again.");
  }
}

/** What writing a worksheet works with. */
export interface WorksheetDeps {
  store: Store;
  streamer: Streamer;
  verifier?: Verifier | undefined;
  art?: ArtLibrary | undefined;
  home: string;
}

/** How far the writing is (one concept after another, then each concept's problems written and checked). */
export type WorksheetProgress = Record<string, unknown>;

/** What writing a worksheet needs, the same for each of its concepts. */
export interface WritingJob {
  goal: Goal;
  config: Config;
  body: MakeRequest;
  onProgress: (p: WorksheetProgress) => void;
  signal: AbortSignal;
  /** Each concept's problem writer's prompt chosen for it (PX4, **Make it again**); none, fresh. */
  prompt?: ChosenPrompt | null;
}

/**
 * The concepts chosen for the worksheet, once each is known to have practice of its own in this goal. Throws why it
 * can't be made (a concept not here, one studied elsewhere, no practice for it, too few problems for the concepts).
 */
export function conceptsForWorksheet(deps: Pick<WorksheetDeps, "store" | "verifier">, goal: Goal, body: MakeRequest): Concept[] {
  const { store } = deps;
  // Concepts of this goal that have practice of their own (not studied elsewhere, not a topic with its own roadmap).
  const all = new Map(store.concepts(goal.id).map((c) => [c.id, c]));
  const picked = [...new Set(body.conceptIds)].map((id) => all.get(id));
  if (picked.some((c) => !c)) throw new HttpError(404, "not_found", "A concept of this worksheet isn't in this goal.");
  const concepts = picked.map((c) => c!);
  // Each concept chosen gets at least one problem.
  if (body.count < concepts.length) throw new HttpError(400, "invalid", `Ask for at least ${concepts.length} problems: one for each concept.`);
  for (const c of concepts) {
    if (c.subgoal || c.sameAs || c.big) throw new HttpError(409, "elsewhere", `"${c.title}" is studied on its own roadmap or in another goal: make its worksheet there.`);
    const pack = packFor(c);
    if (!pack) throw new HttpError(409, "pack_unsupported", `Practice for "${c.title}" isn't available yet, so it can't be on a worksheet.`);
    if (pack.needsVerifier && !deps.verifier) throw new HttpError(503, "verifier", "The checker isn't available.");
  }
  return concepts;
}

/** One concept's share: its problems, how many the checker turned down, and whether a reply couldn't be read at all. */
interface WrittenShare {
  problems: WrittenProblem[];
  rejected: number;
  unreadable: boolean;
}

/** The problems already made for a concept (in practice, a lesson or another worksheet): new ones aren't to repeat them. */
function madeAlready(store: Store, conceptId: string): string[] {
  return store.items(conceptId).map((r) => String((r.body as BaseItem).prompt ?? ""));
}

/**
 * The prompt a part of a concept's share is written with, when one was chosen (PX4): as it is for the first part; for a
 * later one, with the problems written so far named, not to be repeated.
 */
function partPrompt(chosen: PromptPair | null, written: readonly WrittenProblem[]): PromptPair | null {
  if (!chosen) return null;
  return promptWithKept(chosen, written.map((w) => w.item));
}

/** Write one concept's share of the problems; `rejected` is how many the checker turned down on the way. */
async function writeShare(deps: WorksheetDeps, { goal, config, body, onProgress, signal, prompt }: WritingJob, concept: Concept, share: number): Promise<WrittenShare> {
  const { store } = deps;
  const pack = packFor(concept)!;
  const ctx: PackContext = { streamer: deps.streamer, config, verifier: deps.verifier, art: deps.art, goal, signal, sourceTexts: sourceTextsFor(store, concept.id) };
  // New problems, not ones already made for this concept (in practice, a lesson or another worksheet).
  const avoid = madeAlready(store, concept.id);
  const chosen = conceptPrompt(prompt ?? null, concept.id);
  const problems: WrittenProblem[] = [];
  let rejected = 0;
  let unreadable = false;
  // A concept's share is written a few at a time (most writers are asked for half as many again, and a reply holds 20 at most).
  let left = share;
  while (left > 0 && !signal.aborted) {
    const want = Math.min(WRITE_AT_ONCE, left);
    const result = await generateItems(pack, ctx, {
      use: "practice",
      concept,
      count: want,
      difficulty: 2,
      avoid,
      ...(body.wording ? { wording: body.wording } : {}),
      onProgress: (p) => onProgress({ ...p, concept: concept.title }),
      prompt: partPrompt(chosen, problems),
    });
    rejected += result.rejected.length;
    if (result.rejected.some(isUnreadable)) unreadable = true;
    for (const item of result.items) {
      problems.push({ conceptId: concept.id, pack: pack.id, item, model: result.model });
      avoid.push(item.prompt);
    }
    // The checker let none through this time: more of the same would cost the same and likely end the same.
    if (result.items.length === 0) break;
    left -= result.items.length;
  }
  return { problems, rejected, unreadable };
}

/**
 * Each concept's problem writer's prompt a worksheet asked for like this would send now (PX4), made without calling a
 * model, with the practice prompts in use (`overrides`, PX5): what **Edit…** starts from; null for a concept whose pack gathers its material first (art).
 */
export function freshWorksheetPrompts(store: Store, goal: Goal, body: MakeRequest, concepts: Concept[], overrides: PromptOverrides | undefined): Map<string, PromptPair | null> {
  const shares = shareOut(body.count, concepts.length);
  const prompts = new Map<string, PromptPair | null>();
  for (const [i, concept] of concepts.entries()) {
    const pack = packFor(concept)!;
    const ctx = { goal, sourceTexts: sourceTextsFor(store, concept.id) };
    const opts = { use: "practice" as const, concept, count: Math.min(WRITE_AT_ONCE, shares[i]!), difficulty: 2, avoid: madeAlready(store, concept.id), ...(body.wording ? { wording: body.wording } : {}) };
    prompts.set(concept.id, practicePrompt(pack, ctx, opts, overrides));
  }
  return prompts;
}

/** Write every concept's share, one concept after another. */
export async function writeProblems(deps: WorksheetDeps, job: WritingJob, concepts: Concept[]): Promise<{ made: WrittenProblem[]; rejected: number; unreadable: boolean }> {
  const shares = shareOut(job.body.count, concepts.length);
  // Kept here until every concept is written: nothing is stored unless the whole worksheet is made, so canceling,
  // or a failure part-way, leaves no stray problems behind.
  const made: WrittenProblem[] = [];
  let rejected = 0;
  let unreadable = false;
  for (const [i, concept] of concepts.entries()) {
    job.onProgress({ stage: "concept", concept: concept.title, done: i, total: concepts.length });
    const written = await writeShare(deps, job, concept, shares[i]!);
    made.push(...written.problems);
    rejected += written.rejected;
    if (written.unreadable) unreadable = true;
  }
  return { made, rejected, unreadable };
}

/** The title asked for, or one from the concepts: the first one's, "and N more" when there are others. */
function worksheetTitle(body: MakeRequest, concepts: Concept[]): string {
  const asked = body.title?.trim();
  if (asked) return asked;
  if (concepts.length === 1) return concepts[0]!.title;
  return `${concepts[0]!.title} and ${concepts.length - 1} more`;
}

/** Store the problems as one worksheet. (Fewer than asked for is said on the worksheet, not hidden: the checker rejected the rest.) */
async function storeWorksheet({ store, home }: WorksheetDeps, { goal, body }: WritingJob, concepts: Concept[], made: WrittenProblem[]): Promise<WorksheetRow> {
  const title = worksheetTitle(body, concepts);
  const w = store.db.tx(() => {
    const created = store.createWorksheet(goal.id, title, made.map((m) => store.addItem(m.conceptId, m.pack, m.item.type, m.item, m.item.difficulty, m.model)), body.count);
    // What it was asked for, for **Make it again** (PX4).
    store.db.run("UPDATE worksheets SET request = ? WHERE id = ?", JSON.stringify(body), created.id);
    return created;
  });
  await writeGoalWorkspace(store, home, goal.id);
  return w;
}

/**
 * Write a worksheet and keep it: the problems of each concept written and proved like practice problems, stored only
 * once all are written (so stopping part-way keeps nothing). Null when it was stopped. Throws when nothing could be made.
 * The queue makes worksheets with this (WQ1).
 */
export async function writeWorksheet(deps: WorksheetDeps, job: WritingJob, concepts: Concept[]): Promise<{ worksheet: WorksheetRow; rejected: number } | null> {
  // Every step of writing it is recorded (PX2), and kept with it once it is saved.
  const built = await withBuildRecord(() => writeProblems(deps, job, concepts));
  const { made, rejected, unreadable } = built.value;
  if (job.signal.aborted) return null;
  // After an edit to the prompt, answers that couldn't be read say the edit may be why (PX4).
  if (made.length === 0 && unreadable && job.prompt?.how === "edited") throw new Error(UNREADABLE_AFTER_EDIT.worksheet);
  if (made.length === 0) throw new NothingMadeError();
  const worksheet = await storeWorksheet(deps, job, concepts, made);
  const how = job.prompt?.how ?? "fresh";
  keepRecord(deps.store.db, { kind: "worksheet", goalId: job.goal.id, subject: worksheet.id, worksheetId: worksheet.id, model: made[0]!.model, steps: built.steps, how, fromRecordId: job.prompt?.fromRecordId ?? null });
  return { worksheet, rejected };
}

/**
 * Make a worksheet the queue holds (WQ1): its request as it was put in the queue, read and checked again; `prompt`:
 * its concepts' prompts chosen for **Make it again** (PX4).
 */
export function worksheetBuilder(deps: WorksheetDeps) {
  return async (goalId: string, request: string, signal: AbortSignal, onProgress: (p: WorksheetProgress) => void, prompt: ChosenPrompt | null = null): Promise<WorksheetRow | null> => {
    const goal = deps.store.getGoal(goalId);
    const body = MakeSchema.parse(JSON.parse(request));
    const concepts = conceptsForWorksheet(deps, goal, body);
    const config = await loadConfig(deps.home);
    const written = await writeWorksheet(deps, { goal, config, body, onProgress, signal, prompt }, concepts);
    return written?.worksheet ?? null;
  };
}

/** A failure while the worksheet was being written, as the `error` event; nothing is said to a browser that has left. */
function sendMakeError(err: unknown, { send, abort }: EventStream): void {
  if (err instanceof ModelCallError) send("error", { message: modelErrorMessage(err) });
  else if (err instanceof NothingMadeError) send("error", { message: err.message });
  else if (err instanceof VerifierError) send("error", { message: `The checker had a problem: ${err.message}` });
  else if (!abort.signal.aborted) {
    console.error("[gateway] worksheet generation failed", err);
    send("error", { message: "Couldn't make the worksheet." });
  }
}

/** `POST /api/goals/:slug/worksheets`: a new worksheet over the chosen concepts, written by a model and streamed as it is made. */
export async function makeWorksheet(ctx: PracticeContext, goal: Goal): Promise<void> {
  const { home, req, res, store } = ctx;
  const deps: WorksheetDeps = { ...ctx.deps, store, home };
  const body = MakeSchema.parse(await readJsonBody(req));
  const concepts = conceptsForWorksheet(deps, goal, body);
  const config = await loadConfig(home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");

  const stream = openEventStream(res);
  const job: WritingJob = { goal, config, body, onProgress: (p) => stream.send("progress", p), signal: stream.abort.signal };
  try {
    // (Asked for and then left: nothing was stored.)
    const written = await writeWorksheet(deps, job, concepts);
    if (written) stream.send("done", { worksheet: view(store, written.worksheet), asked: body.count, rejected: written.rejected });
  } catch (err) {
    sendMakeError(err, stream);
  }
  res.end();
}
