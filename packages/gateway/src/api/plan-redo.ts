import { mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { loadConfig } from "../config.ts";
import { removePdfFile } from "../goal/pdf.ts";
import { estimateGoalPlan } from "../goal/plan-estimate.ts";
import type { ChosenPrompt } from "../models/chosen-prompt.ts";
import type { LessonQueue } from "../session/queue.ts";
import type { Goal, Store } from "../state/store.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { goalDir, writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { PROMPT_BODY_MAX, PromptChoiceSchema, resolvePromptChoice } from "./prompts.ts";
import { rethrowStateError, type PlanContext } from "./plan-context.ts";

/** GET /plan/redo — what starting the roadmap over would remove, and what a new one costs. */
export async function redoPreview(ctx: PlanContext): Promise<void> {
  const { store, goal } = ctx;
  const config = await loadConfig(ctx.home);
  let estimate = null;
  if (config.models.primary) {
    estimate = await quickEstimate(() => {
      const openrouter = (ctx.deps as { openrouterPrices?: OpenRouterPrices }).openrouterPrices;
      return estimateGoalPlan(store, { db: store.db, config, goalId: goal.id, openrouter }, goal);
    });
  }
  sendJson(ctx.res, 200, { impact: store.redoImpact(goal.id), estimate });
}

const RedoSchema = z.strictObject({
  confirm: z.literal(true),
  /** The planner's prompt for the new roadmap (PX3): with one, it is built at once; fresh or none, as before, it isn't. */
  prompt: PromptChoiceSchema.optional(),
});

/**
 * POST /plan/redo { confirm: true, prompt? } — start the roadmap over (destructive, any time; D58). With a prompt
 * chosen (PX3), the new roadmap is queued with it: the choice is checked, and that a model is connected, before
 * anything is deleted, so a refused choice leaves the roadmap as it was.
 */
export async function redoPlan(ctx: PlanContext): Promise<void> {
  const { store, goal, home } = ctx;
  const { prompt: choice } = RedoSchema.parse(await readJsonBody(ctx.req, PROMPT_BODY_MAX));
  const prompt = await resolvePromptChoice({ ...ctx.deps, store, home }, store, { kind: "plan", goal }, choice, null);
  if (prompt) {
    if (!ctx.deps.lessonQueue) throw new HttpError(503, "state_unavailable", "The lesson queue isn't available.");
    if (!(await loadConfig(home)).models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  }
  await stopWorkOnRoadmap(ctx);
  try {
    const below = store.redoRoadmap(goal.id);
    if (prompt) queueNewRoadmap(ctx.deps.lessonQueue!, store, goal.id, prompt);
    await moveToTrash(home, below);
    for (const g of below) await removePdfFile(home, g.id);
    await writeGoalWorkspace(store, home, goal.id);
    // A sub-goal started over: its parent's PLAN.md says so.
    if (goal.parentGoalId) await writeGoalWorkspace(store, home, goal.parentGoalId);
    sendJson(ctx.res, 200, { ok: true, removedSubgoals: below.length, ...(prompt ? { queue: ctx.deps.lessonQueue!.view() } : {}) });
  } catch (err) {
    rethrowStateError(err);
  }
}

/** The new roadmap, queued with the prompt chosen: in place of any build of the old draft the queue still holds. */
function queueNewRoadmap(queue: LessonQueue, store: Store, goalId: string, prompt: ChosenPrompt): void {
  for (const item of store.lessonQueue()) {
    if (item.kind === "plan" && item.goalId === goalId) queue.remove(item.id);
  }
  queue.addPlan(goalId, null, prompt);
}

/** Nothing should be preparing or building for a roadmap that's about to go. */
async function stopWorkOnRoadmap(ctx: PlanContext): Promise<void> {
  const { store, goal, builds } = ctx;
  const preparer = ctx.deps.preparer;
  for (const g of [goal, ...store.descendants(goal.id)]) {
    if (builds.cancel(g.id)) await builds.settled(g.id);
  }
  if (preparer?.cancel(goal.id)) await preparer.settled(goal.id);
  for (const g of store.descendants(goal.id)) {
    if (preparer?.cancel(g.id)) await preparer.settled(g.id);
  }
}

/** Moves the folders of the sub-goals that were removed into the trash, each under a dated name. */
async function moveToTrash(home: string, removed: Goal[]): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  for (const g of removed) {
    // The roadmap is already gone: a folder that can't be moved is logged, not a failed request.
    try {
      const dir = goalDir(home, g.slug);
      if (!(await stat(dir).catch(() => null))) continue;
      await mkdir(join(home, "trash"), { recursive: true, mode: 0o700 });
      await rename(dir, join(home, "trash", `${g.slug}-${stamp}`));
    } catch (err) {
      console.error(`[gateway] couldn't move ${g.slug} to the trash: ${(err as Error).message}`);
    }
  }
}
