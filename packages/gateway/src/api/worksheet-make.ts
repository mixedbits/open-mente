import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import { sourceTextsFor } from "../library/library.ts";
import { ModelCallError } from "../models/runtime.ts";
import { generateItems } from "../packs/generate.ts";
import { packFor } from "../packs/registry.ts";
import type { BaseItem, PackContext } from "../packs/types.ts";
import type { Goal, Store } from "../state/store.ts";
import { VerifierError } from "../verify/verifier.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody } from "./http.ts";
import { modelErrorMessage, openEventStream, type EventStream, type PracticeContext } from "./practice-shared.ts";
import { shareOut, view, WORKSHEET_CONCEPTS_MAX, WORKSHEET_MAX, WRITE_AT_ONCE } from "./worksheet-shared.ts";

const MakeSchema = z.strictObject({
  conceptIds: z.array(z.string().min(1).max(64)).min(1).max(WORKSHEET_CONCEPTS_MAX),
  count: z.number().int().min(3).max(WORKSHEET_MAX).default(10),
  title: z.string().trim().max(120).optional().nullable(),
  /** How the problems should be worded (WS8): names, places, what the learners know. */
  wording: z.string().trim().max(500).optional().nullable(),
});
type MakeRequest = z.infer<typeof MakeSchema>;

type Concept = ReturnType<Store["concepts"]>[number];

/** A problem written for the worksheet, not stored yet. */
interface WrittenProblem {
  conceptId: string;
  pack: string;
  item: BaseItem;
  model: string | null;
}

/** What writing a worksheet needs, the same for each of its concepts. */
interface WritingJob {
  goal: Goal;
  config: Config;
  body: MakeRequest;
  stream: EventStream;
}

/** The concepts chosen for the worksheet, once each is known to have practice of its own in this goal. */
function conceptsForWorksheet({ deps, store }: PracticeContext, goal: Goal, body: MakeRequest): Concept[] {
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

/** Write one concept's share of the problems; `rejected` is how many the checker turned down on the way. */
async function writeShare({ deps, store }: PracticeContext, { goal, config, body, stream }: WritingJob, concept: Concept, share: number): Promise<{ problems: WrittenProblem[]; rejected: number }> {
  const { send, abort } = stream;
  const pack = packFor(concept)!;
  const ctx: PackContext = { streamer: deps.streamer, config, verifier: deps.verifier, art: deps.art, goal, signal: abort.signal, sourceTexts: sourceTextsFor(store, concept.id) };
  // New problems, not ones already made for this concept (in practice, a lesson or another worksheet).
  const avoid = store.items(concept.id).map((r) => String((r.body as BaseItem).prompt ?? ""));
  const problems: WrittenProblem[] = [];
  let rejected = 0;
  // A concept's share is written a few at a time (a writer is asked for half as many again, and a reply holds 20 at most).
  let left = share;
  while (left > 0 && !abort.signal.aborted) {
    const want = Math.min(WRITE_AT_ONCE, left);
    const result = await generateItems(pack, ctx, { concept, count: want, difficulty: 2, avoid, ...(body.wording ? { wording: body.wording } : {}), onProgress: (p) => send("progress", { ...p, concept: concept.title }) });
    rejected += result.rejected.length;
    for (const item of result.items) {
      problems.push({ conceptId: concept.id, pack: pack.id, item, model: result.model });
      avoid.push(item.prompt);
    }
    // The checker let none through this time: more of the same would cost the same and likely end the same.
    if (result.items.length === 0) break;
    left -= result.items.length;
  }
  return { problems, rejected };
}

/** Write every concept's share, one concept after another. */
async function writeProblems(ctx: PracticeContext, job: WritingJob, concepts: Concept[]): Promise<{ made: WrittenProblem[]; rejected: number }> {
  const shares = shareOut(job.body.count, concepts.length);
  // Kept here until every concept is written: nothing is stored unless the whole worksheet is made, so cancelling,
  // or a failure part-way, leaves no stray problems behind.
  const made: WrittenProblem[] = [];
  let rejected = 0;
  for (const [i, concept] of concepts.entries()) {
    job.stream.send("progress", { stage: "concept", concept: concept.title, done: i, total: concepts.length });
    const written = await writeShare(ctx, job, concept, shares[i]!);
    made.push(...written.problems);
    rejected += written.rejected;
  }
  return { made, rejected };
}

/** The title asked for, or one from the concepts: the first one's, "and N more" when there are others. */
function worksheetTitle(body: MakeRequest, concepts: Concept[]): string {
  const asked = body.title?.trim();
  if (asked) return asked;
  if (concepts.length === 1) return concepts[0]!.title;
  return `${concepts[0]!.title} and ${concepts.length - 1} more`;
}

/** Store the problems as one worksheet and send it as the `done` event. */
async function storeWorksheet({ store, home }: PracticeContext, { goal, body, stream }: WritingJob, concepts: Concept[], made: WrittenProblem[], rejected: number): Promise<void> {
  const title = worksheetTitle(body, concepts);
  const w = store.db.tx(() => store.createWorksheet(goal.id, title, made.map((m) => store.addItem(m.conceptId, m.pack, m.item.type, m.item, m.item.difficulty, m.model)), body.count));
  await writeGoalWorkspace(store, home, goal.id);
  // Fewer than asked for is said on the worksheet, not hidden: the checker rejected the rest.
  stream.send("done", { worksheet: view(store, w), asked: body.count, rejected });
}

/** A failure while the worksheet was being written, as the `error` event; nothing is said to a browser that has left. */
function sendMakeError(err: unknown, { send, abort }: EventStream): void {
  if (err instanceof ModelCallError) send("error", { message: modelErrorMessage(err) });
  else if (err instanceof VerifierError) send("error", { message: `The checker had a problem: ${err.message}` });
  else if (!abort.signal.aborted) {
    console.error("[gateway] worksheet generation failed", err);
    send("error", { message: "Couldn't make the worksheet." });
  }
}

/** `POST /api/goals/:slug/worksheets`: a new worksheet over the chosen concepts, written by a model and streamed as it is made. */
export async function makeWorksheet(ctx: PracticeContext, goal: Goal): Promise<void> {
  const { home, req, res } = ctx;
  const body = MakeSchema.parse(await readJsonBody(req));
  const concepts = conceptsForWorksheet(ctx, goal, body);
  const config = await loadConfig(home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");

  const stream = openEventStream(res);
  const job: WritingJob = { goal, config, body, stream };
  try {
    const { made, rejected } = await writeProblems(ctx, job, concepts);
    if (stream.abort.signal.aborted) {
      // Asked for and then left: nothing was stored.
    } else if (made.length === 0) {
      stream.send("error", { message: "No problems could be made for this worksheet just now. Try again." });
    } else {
      await storeWorksheet(ctx, job, concepts, made, rejected);
    }
  } catch (err) {
    sendMakeError(err, stream);
  }
  res.end();
}
