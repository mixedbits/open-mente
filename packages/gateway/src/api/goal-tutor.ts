import type { IncomingMessage, ServerResponse } from "node:http";
import { WIDGET_CHARS } from "@openmente/plugin-sdk";
import { z } from "zod";
import { loadConfig, openmenteHome, type Config } from "../config.ts";
import type { FigureStage } from "../draw/figure-revise.ts";
import { archiveConversation, archivedConversations, archivedMessages, askGoalTutor, clearGoalMessages, deleteArchived, unarchiveConversation, GOAL_TUTOR_CHARS, GOAL_TUTOR_HISTORY, goalMessages, GOAL_TUTOR_SYSTEM, otherGoalNames, otherGoalsForTutor, roadmapForTutor, settleProposal } from "../goal/tutor.ts";
import { chainFor, ModelCallError, type Streamer } from "../models/runtime.ts";
import { withFigureOpen } from "../plugins/taking-part.ts";
import type { SessionPreparer } from "../session/prepare.ts";
import type { Fields } from "../standing/fields.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { estimateCalls, type Part } from "../usage/estimate.ts";
import { quickEstimate, withDrawing } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { withUsage } from "../usage/scope.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { abortOnClose, HttpError, readJsonBody, sendJson } from "./http.ts";
import { modelErrorMessage, openEventStream } from "./practice-shared.ts";

export interface GoalTutorDeps {
  store?: Store;
  home?: string;
  streamer: Streamer;
  openrouterPrices?: OpenRouterPrices;
  fields?: Fields;
  preparer?: SessionPreparer;
}

const AskSchema = z.object({
  question: z.string().trim().min(2).max(GOAL_TUTOR_CHARS),
  /** Answer as server-sent events: what is happening to a figure (D166), then the turn; else the turn whole. */
  stream: z.boolean().optional(),
  /** The block of a plugin's figure the learner has open beside the tutor, on the goal's page. */
  figure: z.string().max(WIDGET_CHARS).optional(),
});

/**
 * The tutor on a goal's page (D94). `GET /api/goals/:id/tutor`: the conversation, and what one
 * question costs. `POST`: ask (one tutor call; one more when it asks for the other goals' concepts, and one when a proposed change has to be put right).
 * `DELETE`: clear the conversation. `POST /api/goals/:id/tutor/archive`: put it away and begin a new one (AR1);
 * `GET`, `POST` and `DELETE` of `…/archive/:at` read one put away, go on with it, and delete it. `POST /api/goals/:id/tutor/:message/apply|discard`: settle the
 * roadmap changes a reply proposed; no model is called.
 */
export async function handleGoalTutor(deps: GoalTutorDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  try {
    return await handle(deps, req, res, path);
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400, err.code, err.message);
    throw err;
  }
}

async function handle(deps: GoalTutorDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const one = /^\/api\/goals\/([A-Za-z0-9-]+)\/tutor$/.exec(path);
  const settle = /^\/api\/goals\/([A-Za-z0-9-]+)\/tutor\/(\d+)\/(apply|discard)$/.exec(path);
  const archive = /^\/api\/goals\/([A-Za-z0-9-]+)\/tutor\/archive(?:\/((?:[0-9TZ.-]|:|%3A){20,40}))?$/.exec(path);
  if (!one && !settle && !archive) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "The tutor isn't available.");
  const home = deps.home ?? openmenteHome();
  const method = req.method ?? "GET";
  const goal = store.getGoal((one ?? settle ?? archive)![1]!);
  if (goal.space) throw new HttpError(404, "not_found", "A research space has its own tutor, beside its document.");
  if (archive) {
    const at = archive[2] && decodeURIComponent(archive[2]);
    if (method === "GET" && at) {
      sendJson(res, 200, { messages: archivedMessages(store, goal.id, at) });
      return true;
    }
    if (method === "POST") at ? unarchiveConversation(store, goal.id, at) : archiveConversation(store, goal.id);
    else if (method === "DELETE" && at) deleteArchived(store, goal.id, at);
    else throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    sendJson(res, 200, { messages: goalMessages(store, goal.id), archived: archivedConversations(store, goal.id) });
    return true;
  }
  if (settle && method === "POST") {
    // A lesson being written for the roadmap as it is stops first: it would otherwise finish and be served.
    if (settle[3] === "apply" && deps.preparer?.cancel(goal.id)) await deps.preparer.settled(goal.id);
    const message = settleProposal(store, goal, Number(settle[2]), settle[3] as "apply" | "discard");
    if (message.proposal?.status === "applied") {
      await writeGoalWorkspace(store, home, goal.id);
      // The goals a concept is now studied in say so in their files too.
      const others = new Set<string>();
      for (const c of message.proposal.changes) {
        const g = c.op === "sameAs" ? store.db.get<{ goal_id: string }>("SELECT goal_id FROM concepts WHERE id = ?", c.other)?.goal_id : undefined;
        if (g) others.add(g);
      }
      for (const g of others) await writeGoalWorkspace(store, home, g);
      // Sort any new concepts into fields (K1), in the background.
      void deps.fields?.prepare();
    }
    sendJson(res, 200, { message });
    return true;
  }
  if (one && method === "GET") {
    const config = await loadConfig(home);
    const model = chainFor(config, "tutor")[0] ?? null;
    // What goes with every question: the roadmap, the other goals' names and the recent turns, at about four characters a token, and the instructions.
    const messages = goalMessages(store, goal.id);
    const history = messages.slice(-GOAL_TUTOR_HISTORY).reduce((chars, m) => chars + m.text.length, 0);
    const promptTokens = Math.ceil((GOAL_TUTOR_SYSTEM.length + roadmapForTutor(store, goal).text.length + otherGoalNames(store, goal).length + history) / 4);
    // Asked for by the tutor when a question needs them, in a second call.
    const otherConcepts = Math.ceil(otherGoalsForTutor(store, goal, new Map()).length / 4);
    // One question: the roadmap and the recent turns go with it. At its most (FX7): a proposed change the roadmap refuses
    // is asked for once more, and a picture asked for carries the figures help (FE4), and the tutor looks at it (D166).
    const reply: Part = { purpose: "tutor", calls: [1, 1], among: "plain", extraInput: promptTokens };
    // And once more with the other goals' concepts, when it asks for them.
    const atMost = withDrawing(reply, otherConcepts).map((part) => (part.purpose === "tutor" ? { ...part, calls: [1, 3] as [number, number] } : part));
    const ectx = { db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices };
    const [estimate, more] = model ? await Promise.all([quickEstimate(() => estimateCalls(ectx, [reply])), quickEstimate(() => estimateCalls(ectx, atMost))]) : [null, null];
    sendJson(res, 200, { messages, archived: archivedConversations(store, goal.id), ask: model ? { estimate, more, model } : null });
    return true;
  }
  if (one && method === "DELETE") {
    const { shown } = z.object({ shown: z.number().int().optional() }).parse(await readJsonBody(req));
    clearGoalMessages(store, goal.id, shown);
    sendJson(res, 200, { messages: [] });
    return true;
  }
  if (one && method === "POST") {
    const { question, stream, figure } = AskSchema.parse(await readJsonBody(req));
    const config = await loadConfig(home);
    if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
    if (stream) {
      await withFigureOpen(figure, () => streamGoalTutor(deps, store, goal, config, question, res));
      return true;
    }
    // Stop pressed, or the page left: the browser drops the request, and the model call stops with it.
    const abort = abortOnClose(res);
    try {
      const turn = await withFigureOpen(figure, () => withUsage({ goalId: goal.id }, () => askGoalTutor({ streamer: deps.streamer, config, signal: abort.signal, openrouter: deps.openrouterPrices }, store, goal, question)));
      sendJson(res, 200, { messages: [turn.asked, turn.reply] });
    } catch (err) {
      // No one is waiting for an answer, and nothing was kept.
      if (!abort.signal.aborted) throw err;
      res.end();
    }
    return true;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}

/** What the page is told when a streamed turn fails. */
function goalTutorError(err: unknown): string {
  if (err instanceof ModelCallError) return modelErrorMessage(err);
  if (err instanceof StateError) return err.message;
  return "The tutor couldn't answer.";
}

/**
 * The goal tutor's turn as server-sent events (D166): `figure` while a figure is drawn and then checked, so the page
 * shows a card in its place, then `done` with the turn (or `error`). Stop, or the page leaving, stops it.
 */
async function streamGoalTutor(deps: GoalTutorDeps, store: Store, goal: Goal, config: Config, question: string, res: ServerResponse): Promise<void> {
  const { send, abort } = openEventStream(res);
  try {
    const llm = { streamer: deps.streamer, config, signal: abort.signal, openrouter: deps.openrouterPrices, onFigure: (stage: FigureStage) => send("figure", { stage }) };
    const turn = await withUsage({ goalId: goal.id }, () => askGoalTutor(llm, store, goal, question));
    send("done", { messages: [turn.asked, turn.reply] });
  } catch (err) {
    if (!abort.signal.aborted) send("error", { message: goalTutorError(err) });
  }
  res.end();
}
