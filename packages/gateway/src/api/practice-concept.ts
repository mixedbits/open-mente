import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import { sourceTextsFor } from "../library/library.ts";
import { withBuildRecord } from "../models/build-record.ts";
import { UNREADABLE_AFTER_EDIT, type ChosenPrompt } from "../models/chosen-prompt.ts";
import { ModelCallError } from "../models/runtime.ts";
import { generateItems, isUnreadable } from "../packs/generate.ts";
import { packFor } from "../packs/registry.ts";
import type { BaseItem, PackContext } from "../packs/types.ts";
import { keepBatchRecord } from "../state/build-records.ts";
import type { Store } from "../state/store.ts";
import { bandOf } from "../learner/band.ts";
import { VerifierError } from "../verify/verifier.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { PROMPT_BODY_MAX, PromptChoiceSchema, resolvePromptChoice } from "./prompts.ts";
import { estimatePractice, quickEstimate } from "../usage/features.ts";
import { assetsOf, checksOf } from "./session-context.ts";
import { modelErrorMessage, openEventStream, practiceItems, publicItem, toHttp, type EventStream, type PracticeContext } from "./practice-shared.ts";

const GenerateSchema = z.strictObject({
  count: z.number().int().min(1).max(10).default(5),
  difficulty: z.number().int().min(1).max(3).default(2),
  types: z.array(z.string().max(20)).min(1).optional(),
  /** **5 more problems** with the writer's prompt chosen (PX4): fresh (the plain button), the same as last time, or edited. */
  prompt: PromptChoiceSchema.optional(),
});
type GenerateRequest = z.infer<typeof GenerateSchema>;

type ConceptWithGoal = ReturnType<Store["conceptWithGoal"]>;
type Pack = NonNullable<ReturnType<typeof packFor>>;

/** What "5 more problems" would take with the drill model (tokens; cost when priced). Never blocks the page. */
async function moreProblemsEstimate({ deps, store, home }: PracticeContext, { concept, goal }: Pick<ConceptWithGoal, "concept" | "goal">) {
  const pack = packFor(concept, goal.id);
  // One that writes nothing costs nothing.
  if (!pack || pack.supply) return null;
  if (pack.needsVerifier && !deps.verifier) return null;
  return quickEstimate(async () => {
    const config = await loadConfig(home);
    if (!config.models.primary) return null;
    return estimatePractice({ db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices });
  });
}

/**
 * The check of the latest lesson on this concept whose questions name its objectives (LQ1), with what was answered:
 * for its results by objective (GI3). Null when no such lesson has an answer yet (lessons written before LQ1 name none).
 */
export function lastObjectiveCheck(store: Store, conceptId: string) {
  // A concept studied in another goal (D93): its lessons are that concept's, as its score is.
  const recent = store.db.all<{ id: string }>(
    "SELECT id FROM sessions WHERE started_at IS NOT NULL AND json_extract(blueprint, '$.focus.conceptId') = ? ORDER BY started_at DESC LIMIT 10",
    store.studiedAs(conceptId),
  );
  for (const { id } of recent) {
    const s = store.session(id);
    const lesson = assetsOf(s).lesson;
    const checks = checksOf(s);
    // One with an answer to a question of its own that names an objective it has.
    const named = (index: number) => {
      const q = lesson?.checkQuestions[index];
      return !!q?.objective && !q.extra;
    };
    if (!lesson?.objectives?.length || !checks.some((c) => named(c.index))) continue;
    return {
      at: s.endedAt ?? s.startedAt,
      objectives: lesson.objectives ?? [],
      questions: lesson.checkQuestions.map((q) => ({ ...(q.objective ? { objective: q.objective } : {}), ...(q.extra ? { extra: true } : {}) })),
      checks: checks.map((c) => ({ index: c.index, score: c.score })),
    };
  }
  return null;
}

/** `GET /api/concepts/:id/practice`: the concept's practice page. */
export async function sendConceptPractice(ctx: PracticeContext, conceptId: string): Promise<void> {
  const { store, res } = ctx;
  try {
    const { goal, concept: c } = store.conceptWithGoal(conceptId);
    const estimate = await moreProblemsEstimate(ctx, { concept: c, goal });
    sendJson(res, 200, {
      estimate,
      goal: { slug: goal.slug, statement: goal.statement, mode: goal.mode },
      // The age band the page is laid out for (D101): the youngest answer without the formula box (PW1).
      band: bandOf(goal.audienceGrade)?.id ?? null,
      concept: c,
      supported: !!packFor(c, goal.id),
      // Skills improve gradually: show the recent scores, not just the mastery estimate.
      trend: store.evidenceTrend(c.id),
      // What the score is made of: the answers, how much each counts, and the one that moved it last (GI1).
      working: store.scoreWorking(c.id),
      // Its score over time, with the moments its level changed (GI5).
      history: store.conceptHistory(c.id),
      // What is left to its next level (GI2).
      nextStep: store.nextStep(c.id),
      // Which objectives the latest lesson's check showed (GI3).
      lastCheck: lastObjectiveCheck(store, c.id),
      // Slips in the steps in its latest lessons, apart from its mix-ups (GI4).
      slips: store.recentSlips(goal.id).get(c.id) ?? [],
      // Assessment questions stay with their assessment while it's open.
      // (Nor a worksheet's problems: those are answered on the worksheet.)
      // (Nor a programming problem written for a pure-math concept: still kept, not shown.)
      items: practiceItems(store, c).map(publicItem),
    });
  } catch (err) {
    toHttp(err);
  }
}

/** The pack that writes this concept's problems, or the reason the concept has no practice of its own here. */
function packToPractise({ deps }: PracticeContext, { concept, goal }: ConceptWithGoal): Pack {
  if (concept.subgoal) throw new HttpError(409, "has_roadmap", `"${concept.title}" has its own roadmap: practise its concepts there.`);
  if (concept.sameAs) throw new HttpError(409, "elsewhere", `"${concept.title}" is studied in another goal, as "${concept.sameAs.title}": practise it there.`);
  if (concept.big) throw new HttpError(409, "big_topic", `"${concept.title}" is a big topic: plan its roadmap first, or choose to study it as one concept.`);
  const pack = packFor(concept, goal.id);
  if (!pack) throw new HttpError(409, "pack_unsupported", `Practice for ${concept.pack} concepts isn't available yet.`);
  if (pack.needsVerifier && !deps.verifier) throw new HttpError(503, "verifier", "The checker isn't available.");
  return pack;
}

/** Write the problems, keep the ones the checker let through, and send them as the `done` event. */
async function writeAndStoreProblems(
  { deps, store }: PracticeContext,
  { goal, concept }: ConceptWithGoal,
  pack: Pack,
  config: Config,
  body: GenerateRequest,
  prompt: ChosenPrompt | null,
  { send, abort }: EventStream,
): Promise<void> {
  const packCtx: PackContext = { streamer: deps.streamer, config, verifier: deps.verifier, art: deps.art, goal, signal: abort.signal, sourceTexts: sourceTextsFor(store, concept.id) };
  const existing = store.items(concept.id).map((r) => String((r.body as BaseItem).prompt ?? ""));
  // Every step of writing them is recorded (PX2), and kept with the batch once it is saved.
  const built = await withBuildRecord(() =>
    generateItems(pack, packCtx, {
      use: "practice",
      concept,
      count: body.count,
      difficulty: body.difficulty,
      ...(body.types ? { types: body.types } : {}),
      avoid: existing,
      onProgress: (p) => send("progress", p),
      prompt,
    }),
  );
  const result = built.value;
  // An edited prompt whose answers couldn't be read: said in plain words (PX4); nothing was made, so nothing is added.
  if (prompt?.how === "edited" && result.items.length === 0 && result.rejected.some(isUnreadable)) {
    send("error", { message: UNREADABLE_AFTER_EDIT.practice });
    return;
  }
  if (pack.supply && result.items.length === 0) {
    send("error", { message: "The plugin that sets these problems had none to give just now. Try again in a few minutes, or at another difficulty." });
    return;
  }
  const ids = result.items.map((item) => store.addItem(concept.id, pack.id, item.type, item, item.difficulty, result.model));
  keepBatchRecord(store.db, { kind: "practice", goalId: goal.id, conceptId: concept.id, model: result.model, steps: built.steps, how: prompt?.how ?? "fresh", fromRecordId: prompt?.fromRecordId ?? null }, ids);
  store.addJournal(
    goal.id,
    "practice",
    `${ids.length} practice problem${ids.length === 1 ? "" : "s"} for "${concept.title}" (${result.rejected.length} rejected by the checker).`,
  );
  send("done", { items: ids.map((id) => publicItem(store.item(id))), rejected: result.rejected.length, model: result.model });
}

/** A failure while the problems were being written, as the `error` event; nothing is said to a browser that has left. */
function sendGenerationError(err: unknown, { send, abort }: EventStream): void {
  if (err instanceof ModelCallError) send("error", { message: modelErrorMessage(err) });
  else if (err instanceof VerifierError) send("error", { message: `The checker had a problem: ${err.message}` });
  else if (!abort.signal.aborted) {
    console.error("[gateway] practice generation failed", err);
    send("error", { message: "Couldn't make practice problems." });
  }
}

/** `POST /api/concepts/:id/practice`: more problems for the concept, written by a model and streamed as they are made. */
export async function generatePractice(ctx: PracticeContext, conceptId: string): Promise<void> {
  const { store, home, req, res } = ctx;
  const body = GenerateSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
  let found: ConceptWithGoal;
  try {
    found = store.conceptWithGoal(conceptId);
  } catch (err) {
    toHttp(err);
  }
  const pack = packToPractise(ctx, found);
  const config = await loadConfig(home);
  if (!config.models.primary && !pack.supply) throw new HttpError(409, "no_model", "Connect a model first.");
  const target = { kind: "practice" as const, goal: found.goal, conceptId: found.concept.id };
  const prompt = await resolvePromptChoice({ ...ctx.deps, store, home }, store, target, body.prompt, null);

  const stream = openEventStream(res);
  try {
    await writeAndStoreProblems(ctx, found, pack, config, body, prompt, stream);
  } catch (err) {
    sendGenerationError(err, stream);
  }
  res.end();
}
