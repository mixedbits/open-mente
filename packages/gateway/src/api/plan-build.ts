import type { OpenRouterPrices } from "../usage/prices.ts";
import type { ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import type { BuildListener } from "../planner/builds.ts";
import { runPlanBuild } from "../planner/run-build.ts";
import type { Goal, Store } from "../state/store.ts";
import { planningChars } from "../space/space.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import type { PlanContext } from "./plan-context.ts";

const GenerateSchema = z.strictObject({
  feedback: z.string().trim().max(2000).optional().nullable(),
  /** Only listen to a build that's running (a page back from a reload): never start one. */
  join: z.boolean().optional(),
});

/**
 * POST /plan — build a draft, or listen to the build that's already running. Progress arrives as
 * server-sent events. The build belongs to the gateway (D59): closing the request doesn't stop it,
 * so a reload loses nothing; POST /plan/cancel stops it.
 */
export async function buildDraft(ctx: PlanContext): Promise<void> {
  const { store, goal, builds, res } = ctx;
  const body = GenerateSchema.parse(await readJsonBody(ctx.req));
  const config = await loadConfig(ctx.home);
  // A build that was just canceled is let finish first, so this request never joins a dying one.
  if (builds.isStopping(goal.id)) await builds.settled(goal.id);
  // Read after the last await: whether to join, answer or start is decided on what is true now.
  const joining = builds.isBuilding(goal.id);
  const starting = !joining && !body.join;
  if (starting) checkCanBuild(store, goal, config);

  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  res.flushHeaders(); // a page joining a quiet build learns at once that it's connected
  const listener = eventWriter(res);
  res.on("close", () => builds.leave(goal.id, listener));
  if (body.join && !joining) {
    // It ended while the page was away: say how, without building again.
    reportEndedBuild(ctx, listener);
    res.end();
    return;
  }
  const feedback = body.feedback ?? null;
  await builds.build(goal.id, listener, (signal, onProgress) => runPlanBuild({ store, streamer: ctx.deps.streamer, home: ctx.home, openrouterPrices: (ctx.deps as { openrouterPrices?: OpenRouterPrices }).openrouterPrices }, config, goal, feedback, signal, onProgress));
  if (!res.writableEnded && !res.destroyed) res.end();
}

/** Refuses a build that can't start: the goal has a roadmap already, or no model is connected. */
export function checkCanBuild(store: Store, goal: Goal, config: Config): void {
  if (store.concepts(goal.id).length > 0) throw new HttpError(409, "has_plan", "This goal already has a roadmap.");
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  // A scan alone (PD2), or no material: a path would come from the model's own knowledge without saying so.
  if (goal.space && planningChars(store, goal) === 0) throw new HttpError(409, "no_material", "This space has no document with text to plan a path from.");
}

/** POST /plan/cancel — stop the build (its model call is aborted; nothing is saved). */
export async function cancelBuild(ctx: PlanContext): Promise<void> {
  const cancelled = ctx.builds.cancel(ctx.goal.id);
  await ctx.builds.settled(ctx.goal.id);
  sendJson(ctx.res, 200, { cancelled });
}

/** Writes each build event to the response as a server-sent event, for as long as the response is open. */
function eventWriter(res: ServerResponse): BuildListener {
  return (e) => {
    if (res.writableEnded || res.destroyed) return;
    const { type, ...data } = e;
    const payload = e.type === "progress" ? e.progress : data;
    res.write(`event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
  };
}

/** Tells a page that came back after the build ended how it ended. */
function reportEndedBuild(ctx: PlanContext, listener: BuildListener): void {
  const last = ctx.builds.status(ctx.goal.id).last;
  const draft = ctx.store.currentPlan(ctx.goal.id);
  if (last?.state === "done" && draft?.status === "draft") {
    listener({ type: "done", plan: draft });
    return;
  }
  if (last?.state === "failed") {
    listener({ type: "error", message: last.message, ...(last.problems ? { problems: last.problems } : {}) });
    return;
  }
  if (last?.state === "cancelled") {
    listener({ type: "cancelled" });
    return;
  }
  // Nothing is known of it (the app was restarted while it was building): say so, don't just go quiet.
  listener({ type: "error", message: "The build was interrupted before it finished, so nothing was saved." });
}
