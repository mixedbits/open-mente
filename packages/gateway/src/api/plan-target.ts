import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import { withBuildRecord } from "../models/build-record.ts";
import { CancelledError, ModelCallError } from "../models/runtime.ts";
import { UNREADABLE_AFTER_EDIT, type ChosenPrompt } from "../models/chosen-prompt.ts";
import { generateExtension, headroom } from "../planner/extend.ts";
import { extensionInputs } from "../planner/extend-inputs.ts";
import { requiredDependents, suggestLowering } from "../planner/lower.ts";
import { PlannerError } from "../planner/planner.ts";
import { linkSpaceSections } from "../space/recommend.ts";
import { linkPath, planningChars } from "../space/space.ts";
import { keepRecord } from "../state/build-records.ts";
import { StateError, type PlanView } from "../state/store.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { PROMPT_BODY_MAX, PromptChoiceSchema, resolvePromptChoice } from "./prompts.ts";
import { modelErrorMessage, rethrowStateError, throttleWriting, type PlanContext } from "./plan-context.ts";

const LEVELS = ["familiar", "working", "proficient", "expert"] as const;
type Level = (typeof LEVELS)[number];

const ExtendSchema = z.strictObject({
  targetLevel: z.enum(LEVELS),
  targetNote: z.string().trim().max(500).optional().nullable(),
  feedback: z.string().trim().max(2000).optional().nullable(),
  /** **Propose again** (PX4): fresh, the same prompt as last time (with the changes added), or an edited one. */
  prompt: PromptChoiceSchema.optional(),
});

const LowerSchema = z.strictObject({
  targetLevel: z.enum(LEVELS),
  targetNote: z.string().trim().max(500).optional().nullable(),
});
const LowerApplySchema = LowerSchema.extend({ conceptIds: z.array(z.string().max(64)).max(200) });

type SendEvent = (event: string, data: unknown) => void;

/**
 * POST /plan/extend — raise the target (G2): the planner proposes additions, streamed like a draft;
 * they're saved for review, and nothing changes until they're approved.
 */
export async function extendPlan(ctx: PlanContext): Promise<void> {
  const { res } = ctx;
  const body = ExtendSchema.parse(await readJsonBody(ctx.req, PROMPT_BODY_MAX));
  const base = planToExtend(ctx, body.targetLevel);
  const config = await loadConfig(ctx.home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  const target = { kind: "extension" as const, goal: ctx.goal, targetLevel: body.targetLevel, targetNote: body.targetNote ?? null };
  const prompt = await resolvePromptChoice({ ...ctx.deps, store: ctx.store, home: ctx.home }, ctx.store, target, body.prompt, body.feedback ?? null);
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const send: SendEvent = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const extension = await proposeAdditions(ctx, config, base, body, prompt, abort.signal, send);
    send("done", { extension });
  } catch (err) {
    if (err instanceof CancelledError || abort.signal.aborted) {
      if (!res.writableEnded && !res.destroyed) send("cancelled", {});
    } else {
      sendExtendFailure(err, prompt, send);
    }
  }
  res.end();
}

/** The approved roadmap that additions go onto; refuses when the target can't be raised to this level. */
function planToExtend(ctx: PlanContext, targetLevel: Level): PlanView {
  const { store, goal } = ctx;
  const base = store.currentPlan(goal.id);
  if (!base || base.status !== "approved") throw new HttpError(409, "no_plan", "Approve a roadmap first.");
  if (LEVELS.indexOf(targetLevel) <= LEVELS.indexOf(goal.targetLevel)) {
    throw new HttpError(400, "invalid_request", "Choose a level above the current target.");
  }
  // Checked before any model call: a full roadmap would fail every attempt and cost each one.
  if (!headroom(base.plan.draft)) {
    throw new HttpError(409, "plan_full", "This roadmap is at its size limit (60 concepts, 16 milestones), so it can't take more. Start a new goal for the next level.");
  }
  // A space goes deeper into its material: with none left there is nothing to plan from, and the
  // additions would be taught from the model's own knowledge without saying so.
  if (goal.space && planningChars(store, goal) === 0) {
    throw new HttpError(409, "no_material", "This space has no material left to go deeper into. Save an article in Resources first.");
  }
  return base;
}

/** Asks the planner for the additions (its progress is sent as it goes) and saves them for review. `prompt`: the planner's prompt chosen (PX4). */
async function proposeAdditions(
  ctx: PlanContext,
  config: Config,
  base: PlanView,
  body: z.infer<typeof ExtendSchema>,
  prompt: ChosenPrompt | null,
  signal: AbortSignal,
  send: SendEvent,
) {
  const { store, goal } = ctx;
  const feedback = body.feedback ?? null;
  const targetNote = body.targetNote ?? null;
  // Every step of proposing them is recorded (PX2), and kept with them once they are saved.
  const built = await withBuildRecord(() => generateExtension({
    ...extensionInputs(store, goal, base, body.targetLevel, targetNote, feedback),
    streamer: ctx.deps.streamer,
    config,
    prompt,
    signal,
    onProgress: throttleWriting((p) => send("progress", p)),
  }));
  const result = built.value;
  const extension = store.saveExtension(goal.id, {
    targetLevel: body.targetLevel,
    targetNote,
    extension: result.extension,
    model: result.model,
    attempts: result.attempts,
    feedback,
  });
  keepRecord(store.db, { kind: "extension", goalId: goal.id, subject: goal.id, extensionId: extension.id, model: result.model, steps: built.steps, how: prompt?.how ?? "fresh", fromRecordId: prompt?.fromRecordId ?? null });
  store.addJournal(goal.id, "plan", `Additions for a ${body.targetLevel} target proposed by ${result.model}.`);
  return extension;
}

/** Tells the page why proposing additions failed (anything but a cancellation). */
function sendExtendFailure(err: unknown, prompt: ChosenPrompt | null, send: SendEvent): void {
  if (err instanceof PlannerError) {
    // After an edit to the prompt, the edit may be why (PX4); the additions there were stay.
    const message = prompt?.how === "edited" ? UNREADABLE_AFTER_EDIT.extension : err.message;
    send("error", { message, problems: err.problems });
    return;
  }
  if (err instanceof ModelCallError) {
    send("error", { message: modelErrorMessage(err) });
    return;
  }
  console.error("[gateway] extending the roadmap failed", err);
  send("error", { message: "Proposing additions failed unexpectedly." });
}

/**
 * POST /plan/lower — lower the target (G2b): the planner suggests which required concepts the lower
 * level doesn't need. Nothing changes; the learner confirms with /plan/lower/apply.
 */
export async function suggestLowerTarget(ctx: PlanContext): Promise<void> {
  const { store, goal, res } = ctx;
  const body = LowerSchema.parse(await readJsonBody(ctx.req));
  requireLowerTarget(ctx, body.targetLevel);
  const concepts = store.concepts(goal.id);
  const config = await loadConfig(ctx.home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const suggestion = await suggestLowering({
      streamer: ctx.deps.streamer,
      config,
      goal,
      // Topics with their own roadmap aren't offered: setting one aside would leave that roadmap running.
      concepts: concepts.filter((c) => !c.optional && !c.subgoal),
      // They stay required, so nothing they build on can be set aside either.
      kept: concepts.filter((c) => !c.optional && c.subgoal),
      target: body.targetLevel,
      targetNote: body.targetNote ?? null,
      signal: abort.signal,
    });
    sendJson(res, 200, suggestion);
  } catch (err) {
    if (err instanceof CancelledError || abort.signal.aborted) return;
    if (err instanceof PlannerError) throw new HttpError(502, "planner", err.message);
    if (err instanceof ModelCallError) throw new HttpError(502, "model", modelErrorMessage(err));
    throw err;
  }
}

/** POST /plan/lower/apply — lower the target and set aside the concepts the learner confirmed. */
export async function applyLowerTarget(ctx: PlanContext): Promise<void> {
  const { store, goal } = ctx;
  const body = LowerApplySchema.parse(await readJsonBody(ctx.req));
  requireLowerTarget(ctx, body.targetLevel);
  const concepts = store.concepts(goal.id);
  const ids = new Set(body.conceptIds);
  // Anything already optional stays so; something still required can't build on an optional concept.
  const optional = new Set([...ids, ...concepts.filter((c) => c.optional).map((c) => c.id)]);
  if (concepts.every((c) => optional.has(c.id))) throw new HttpError(400, "invalid_request", "Keep at least one concept required: there would be nothing left to study.");
  const problems = requiredDependents(concepts, optional);
  if (problems.length) throw new HttpError(400, "invalid_request", problems[0]!);
  try {
    store.lowerTarget(goal.id, body.targetLevel, body.targetNote ?? null, [...ids]);
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(400, err.code, err.message);
    throw err;
  }
  await writeGoalWorkspace(store, ctx.home, goal.id);
  sendJson(ctx.res, 200, { ok: true });
}

/** Lowering needs an approved roadmap and a level below the goal's current target. */
function requireLowerTarget(ctx: PlanContext, targetLevel: Level): void {
  const base = ctx.store.currentPlan(ctx.goal.id);
  if (!base || base.status !== "approved") throw new HttpError(409, "no_plan", "Approve a roadmap first.");
  if (LEVELS.indexOf(targetLevel) >= LEVELS.indexOf(ctx.goal.targetLevel)) {
    throw new HttpError(400, "invalid_request", "Choose a level below the current target.");
  }
}

/** POST /plan/extend/:id/approve — append the additions and raise the target. */
export async function approveExtension(ctx: PlanContext, extensionId: number): Promise<void> {
  const { store, goal } = ctx;
  try {
    // In a research space the new concepts' readings are the sections that teach them, as for the first
    // path. Approved and linked together: steps are never added without their readings.
    const extension = store.db.tx(() => {
      const approved = store.approveExtension(goal.id, extensionId);
      linkPath(store, goal, approved.extension);
      linkSpaceSections(store, goal.id, approved.extension.concepts.map((c) => c.title));
      return approved;
    });
    await writeGoalWorkspace(store, ctx.home, goal.id);
    // Sort the new concepts into fields (K1), in the background.
    void ctx.deps.fields?.prepare();
    sendJson(ctx.res, 200, { extension });
  } catch (err) {
    rethrowStateError(err);
  }
}

/** DELETE /plan/extend/:id — discard the proposed additions. */
export function discardExtension(ctx: PlanContext, extensionId: number): void {
  try {
    ctx.store.discardExtension(ctx.goal.id, extensionId);
    sendJson(ctx.res, 200, { ok: true });
  } catch (err) {
    rethrowStateError(err);
  }
}
