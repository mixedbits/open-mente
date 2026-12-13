import { mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { loadConfig } from "../config.ts";
import { planningChars } from "../space/space.ts";
import type { Goal } from "../state/store.ts";
import { estimatePlan } from "../usage/estimate.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { goalDir, writeGoalWorkspace } from "../workspace/write.ts";
import { readJsonBody, sendJson } from "./http.ts";
import { rethrowStateError, type PlanContext } from "./plan-context.ts";

/** GET /plan/redo — what starting the roadmap over would remove, and what a new one costs. */
export async function redoPreview(ctx: PlanContext): Promise<void> {
  const { store, goal } = ctx;
  const config = await loadConfig(ctx.home);
  let estimate = null;
  if (config.models.primary) {
    estimate = await quickEstimate(() => {
      const openrouter = (ctx.deps as { openrouterPrices?: OpenRouterPrices }).openrouterPrices;
      const materialChars = goal.space ? planningChars(store, goal) : 0;
      return estimatePlan({ db: store.db, config, openrouter }, materialChars);
    });
  }
  sendJson(ctx.res, 200, { impact: store.redoImpact(goal.id), estimate });
}

/** POST /plan/redo { confirm: true } — start the roadmap over (destructive, any time; D58). */
export async function redoPlan(ctx: PlanContext): Promise<void> {
  const { store, goal, home } = ctx;
  z.strictObject({ confirm: z.literal(true) }).parse(await readJsonBody(ctx.req));
  await stopWorkOnRoadmap(ctx);
  try {
    const below = store.redoRoadmap(goal.id);
    await moveToTrash(home, below);
    await writeGoalWorkspace(store, home, goal.id);
    // A sub-goal started over: its parent's PLAN.md says so.
    if (goal.parentGoalId) await writeGoalWorkspace(store, home, goal.parentGoalId);
    sendJson(ctx.res, 200, { ok: true, removedSubgoals: below.length });
  } catch (err) {
    rethrowStateError(err);
  }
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
