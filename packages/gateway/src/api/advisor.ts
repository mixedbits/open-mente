import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { drawingTurn, figureHelpFor } from "../draw/figure-rule.ts";
import { holdBackFigures } from "../draw/figure-revise.ts";
import { lookAtFigures, tutorFigureLook } from "../draw/figure-look.ts";
import { pluginsForAdvisor } from "../plugins/taking-part.ts";
import { ADVISOR_CHARS, ADVISOR_HISTORY, advisorMessages, advisorSystemPrompt, archiveAdvisor, archivedAdvisor, archivedAdvisorMessages, clearAdvisor, deleteArchivedAdvisor, keepAdvisorTurn, lastAdvisorMessage, startAdvisedGoal, unarchiveAdvisor } from "../goal/advisor.ts";
import { chainFor, ModelCallError, resolveTarget, streamWithFallback, type Streamer } from "../models/runtime.ts";
import { StateError, type Store } from "../state/store.ts";
import { estimateCalls, type Part } from "../usage/estimate.ts";
import { quickEstimate, withDrawing } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { withUsage } from "../usage/scope.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { abortOnClose, HttpError, readJsonBody, sendJson } from "./http.ts";
import { friendlyModelError } from "./setup.ts";

export interface AdvisorDeps {
  store?: Store;
  home?: string;
  streamer: Streamer;
  openrouterPrices?: OpenRouterPrices;
}

const AskSchema = z.object({ question: z.string().trim().min(1).max(ADVISOR_CHARS) });
const ClearSchema = z.object({ shown: z.number().int().nullable().optional() });
const StartSchema = z.object({ title: z.string().trim().min(3).max(200), why: z.string().trim().max(1000).default("") });

/**
 * The advisor (AD1, AD2). `GET /api/advisor`: the conversation, and what a reply costs. `POST`: ask;
 * the reply is streamed as a tutor's is (`delta`, then `done` or `error`), and the turn is kept once it
 * has finished. `DELETE`: clear the conversation. `POST /api/advisor/archive`: put it away and begin a new one (AR2);
 * `GET`, `POST` and `DELETE` of `…/archive/:at` read one put away, go on with it, and delete it. `POST /api/advisor/goals`: start a course a reply
 * proposed (a GOAL line); no model is called.
 */
export async function handleAdvisor(deps: AdvisorDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  try {
    return await handle(deps, req, res, path);
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400, err.code, err.message);
    throw err;
  }
}

/** The longest reply, in output tokens: an answer and a figure with it (FE4: up to 2,400 tokens). */
const ADVISOR_REPLY_TOKENS = 4000;

async function handle(deps: AdvisorDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const archive = /^\/api\/advisor\/archive(?:\/((?:[0-9TZ.-]|:|%3A){20,40}))?$/.exec(path);
  if (path !== "/api/advisor" && path !== "/api/advisor/goals" && !archive) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "The advisor isn't available.");
  const home = deps.home ?? openmenteHome();
  const method = req.method ?? "GET";
  const learner = store.currentLearner();
  if (path === "/api/advisor/goals") {
    if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    const goal = startAdvisedGoal(store, StartSchema.parse(await readJsonBody(req)));
    await writeGoalWorkspace(store, home, goal.id);
    sendJson(res, 200, { slug: goal.slug });
    return true;
  }
  if (archive) {
    if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
    const at = archive[1] && decodeURIComponent(archive[1]);
    if (method === "GET" && at) {
      sendJson(res, 200, { messages: archivedAdvisorMessages(store, learner.id, at) });
      return true;
    }
    if (method === "POST") at ? unarchiveAdvisor(store, learner.id, at) : archiveAdvisor(store, learner.id);
    else if (method === "DELETE" && at) deleteArchivedAdvisor(store, learner.id, at);
    else throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    sendJson(res, 200, { messages: advisorMessages(store, learner.id), archived: archivedAdvisor(store, learner.id), last: lastAdvisorMessage(store, learner.id) });
    return true;
  }
  if (method === "GET") {
    const config = await loadConfig(home);
    const model = chainFor(config, "tutor")[0] ?? null;
    // What goes with every question: the instructions with the learner's goals, and the recent turns, at about four characters a token.
    const history = learner ? advisorMessages(store, learner.id).slice(-ADVISOR_HISTORY).reduce((n, m) => n + m.text.length, 0) : 0;
    const extraInput = learner ? Math.ceil((advisorSystemPrompt(store, learner).length + pluginsForAdvisor().length + history) / 4) : 0;
    const reply: Part = { purpose: "tutor", calls: [1, 1], among: "plain", extraInput };
    const ectx = { db: store.db, config, openrouter: deps.openrouterPrices };
    const [estimate, more] = model ? await Promise.all([quickEstimate(() => estimateCalls(ectx, [reply])), quickEstimate(() => estimateCalls(ectx, withDrawing(reply)))]) : [null, null];
    sendJson(res, 200, { messages: learner ? advisorMessages(store, learner.id) : [], archived: learner ? archivedAdvisor(store, learner.id) : [], last: learner ? lastAdvisorMessage(store, learner.id) : null, ask: model ? { estimate, more, model } : null });
    return true;
  }
  if (method === "DELETE") {
    const { shown } = ClearSchema.parse(await readJsonBody(req));
    if (learner) clearAdvisor(store, learner.id, shown);
    sendJson(res, 200, { messages: [] });
    return true;
  }
  if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  const { question } = AskSchema.parse(await readJsonBody(req));
  if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
  const config = await loadConfig(home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const abort = abortOnClose(res);
  try {
    const before = lastAdvisorMessage(store, learner.id);
    const transcript = advisorMessages(store, learner.id)
      .slice(-ADVISOR_HISTORY)
      .map((m) => `${m.role === "user" ? "Learner" : "Advisor"}: ${m.text.slice(0, 4000)}`)
      .join("\n\n");
    // The first figure is held behind a card until the advisor has looked at it (D166).
    const figures = holdBackFigures({ forward: (d) => send("delta", { text: d }), replace: (text) => send("replace", { text }) }, { look: true });
    const answer = await withUsage({ purpose: "tutor", role: "tutor" }, () =>
      streamWithFallback(
        deps.streamer,
        chainFor(config, "tutor"),
        config,
        // A question that asks for a picture carries the figures help after it (SK2, FE4).
        { systemPrompt: advisorSystemPrompt(store, learner) + pluginsForAdvisor(), messages: [{ role: "user", content: `${transcript ? `Conversation so far:\n${transcript}\n\nLearner: ` : ""}${question}${figureHelpFor(question)}`, timestamp: Date.now() }] },
        figures.push,
        resolveTarget,
        { ...drawingTurn(question, ADVISOR_REPLY_TOKENS), signal: abort.signal, live: true },
      ),
    );
    const look = tutorFigureLook({ streamer: deps.streamer, config, signal: abort.signal, openrouter: deps.openrouterPrices }, question, {}, () => figures.stage("checking"));
    const { text } = await lookAtFigures(answer.text, look);
    figures.finish(text);
    // A reply stopped half way (the learner left the page) isn't kept.
    const kept = !abort.signal.aborted && text.trim() ? keepAdvisorTurn(store, learner.id, question, text.trim(), before) : before;
    send("done", { last: kept });
  } catch (err) {
    const msg = err instanceof ModelCallError ? friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model") : "The advisor couldn't answer.";
    if (!abort.signal.aborted) send("error", { message: msg });
  }
  res.end();
  return true;
}
