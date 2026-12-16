import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { ArtLibrary } from "../art/library.ts";
import { loadConfig, openmenteHome } from "../config.ts";
import { CancelledError, ModelCallError, type Streamer } from "../models/runtime.ts";
import { StandingExams, type ExamRow } from "../standing/exams.ts";
import { Fields } from "../standing/fields.ts";
import { fieldText } from "../standing/text.ts";
import { createNextRungGoal, gap } from "../standing/next.ts";
import { diversity } from "../standing/diversity.ts";
import { estimateExam, estimateOriginalWork, estimateSorting, featureUsage, STANDING_FEATURES } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { learningMap } from "../standing/map.ts";
import { deleteFact, facts, Transcript } from "../standing/transcript.ts";
import { standingView } from "../standing/view.ts";
import { StateError, type Store } from "../state/store.ts";
import { SHOWN_CONCEPTS } from "../state/store.ts";
import type { Verifier } from "../verify/verifier.ts";
import { writeGoalWorkspace, writeStandingFile } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { publicItem } from "./practice.ts";
import { friendlyModelError } from "./setup.ts";

export interface StandingDeps {
  /** Live OpenRouter prices, for estimates (U2). */
  openrouterPrices?: OpenRouterPrices;
  store?: Store;
  streamer: Streamer;
  home?: string;
  fields?: Fields;
  exams?: StandingExams;
  verifier?: Verifier;
  art?: ArtLibrary;
}

const CreateExam = z.strictObject({
  subfieldId: z.string().min(1).max(80),
  /** Standing exams are closed-book: always pledged. */
  pledge: z.literal(true),
});

function toHttp(err: unknown): never {
  if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : 409, err.code, err.message);
  throw err;
}

const logWriteError = (err: unknown) => console.error(`standing: STANDING.md not written: ${(err as Error).message}`);

/** What the standing routes work with: resolved once by `handleStanding`. */
interface StandingContext {
  deps: StandingDeps;
  store: Store;
  fields: Fields;
  exams: StandingExams;
  home: string;
  req: IncomingMessage;
  res: ServerResponse;
}

/**
 * `/api/standing` (fields, rung syllabi, standing, exam readiness), `/api/standing/prepare` (K1–K2),
 * and standing exams: `/api/standing/exams`, `/api/standing/exams/:id[/finish|/abandon]` (K3).
 */
export async function handleStanding(deps: StandingDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const examRoute = /^\/api\/standing\/exams(?:\/([A-Za-z0-9-]+)(?:\/(finish|abandon))?)?$/.exec(path);
  const factRoute = /^\/api\/transcript(?:\/(\d+)\/delete)?$/.exec(path);
  if (path === "/api/map") {
    sendMap(deps, req, res);
    return true;
  }
  if (path !== "/api/standing" && path !== "/api/standing/prepare" && path !== "/api/standing/next-goal" && !examRoute && !factRoute) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Standing isn't available.");
  const method = req.method ?? "GET";
  if (factRoute && handleTranscript(store, method, factRoute[1], res)) return true;
  if (!deps.fields) throw new HttpError(503, "state_unavailable", "Standing isn't available.");
  const exams = deps.exams ?? new StandingExams({ store, streamer: deps.streamer, verifier: deps.verifier, art: deps.art });
  const ctx: StandingContext = { deps, store, fields: deps.fields, exams, home: deps.home ?? openmenteHome(), req, res };

  if (path === "/api/standing" && method === "GET") {
    await sendStanding(ctx);
    return true;
  }
  if (path === "/api/standing/next-goal" && method === "POST") {
    await startNextRungGoal(ctx);
    return true;
  }
  if (path === "/api/standing/prepare" && method === "POST") {
    await prepareStanding(ctx);
    return true;
  }
  if (examRoute && !examRoute[1] && method === "POST") {
    await createExam(ctx);
    return true;
  }
  if (examRoute?.[1]) {
    try {
      if (await handleOneExam(ctx, method, examRoute[1], examRoute[2])) return true;
    } catch (err) {
      toHttp(err);
    }
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}

/** GET /api/map — the map (N5): sources, concepts, syllabus entries and proven links as one graph. Read-only. */
function sendMap(deps: StandingDeps, req: IncomingMessage, res: ServerResponse): void {
  if (!deps.store) throw new HttpError(503, "state_unavailable", "The map isn't available.");
  if ((req.method ?? "GET") !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  sendJson(res, 200, learningMap(deps.store));
}

/**
 * `/api/transcript` — the tutors' transcript (K4): every fact with its source; the learner can delete any of them
 * (`POST /api/transcript/:id/delete`). False when the method isn't one the route takes.
 */
function handleTranscript(store: Store, method: string, factId: string | undefined, res: ServerResponse): boolean {
  if (!factId && method === "GET") {
    sendJson(res, 200, { facts: facts(store) });
    return true;
  }
  if (factId && method === "POST") {
    if (!deleteFact(store, Number(factId))) throw new HttpError(404, "not_found", "That note is already gone.");
    sendJson(res, 200, { facts: facts(store) });
    return true;
  }
  return false;
}

/** An exam with its questions as the learner sees them. */
function examView({ store, exams }: StandingContext, e: ExamRow) {
  return { ...e, items: exams.itemIds(e.id).map((id) => publicItem(store.item(id))) };
}

type StandingView = ReturnType<typeof standingView>;

/** What the next action would cost, with the learner's models (U2). Never blocks the page. */
function standingEstimates(ctx: StandingContext, view: StandingView) {
  // An estimate is a courtesy: if prices are slow to arrive (a live price list that isn't answering), the page goes without.
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 1500).unref());
  return Promise.race([computeEstimates(ctx, view), timeout]).catch((err: unknown) => {
    console.error(`standing: estimates skipped: ${(err as Error).message}`);
    return null;
  });
}

/** What each exam that is ready would cost, and what sorting the concepts not yet placed would. Null when no model is connected. */
async function computeEstimates({ deps, store, fields, exams, home }: StandingContext, view: StandingView) {
  const ctx = { db: store.db, config: await loadConfig(home), openrouter: deps.openrouterPrices };
  if (!ctx.config.models.primary) return null;
  const ready = view.flatMap((f) => f.subfields).flatMap((s) => {
    const r = exams.ready(s);
    return r.rung === null ? [] : [{ s, r }];
  });
  const p = fields.pending();
  const unsortedGoals = store.db.get<{ n: number }>(`SELECT COUNT(DISTINCT goal_id) AS n FROM concepts WHERE subfield_id IS NULL AND id IN ${SHOWN_CONCEPTS}`)!.n;
  const jobs = unsortedGoals + p.noSyllabus + fields.matchingCalls();
  // Together, not one after another: a slow price lookup is paid once.
  const [examList, sorting] = await Promise.all([
    Promise.all(ready.map(({ s, r }) => (r.originalWork ? estimateOriginalWork(ctx) : estimateExam(ctx, exams.questions(s))))),
    jobs > 0 ? estimateSorting(ctx, jobs) : null,
  ]);
  return { exam: Object.fromEntries(ready.map(({ s }, i) => [s.id, examList[i]!])), sorting };
}

/** Everything the standing page shows. */
async function standingBody(ctx: StandingContext) {
  const { store, fields, exams } = ctx;
  const view = standingView(store);
  const all = exams.list();
  const learner = store.currentLearner();
  return {
    /** Tokens and cost of the standing features so far, by feature (U2). */
    usage: featureUsage(store.db, STANDING_FEATURES),
    estimates: await standingEstimates(ctx, view),
    fields: view,
    /** Open mix-ups that come back across concepts, grouped (GI4). */
    mixUps: learner ? store.recurringMixUps(learner.id) : [],
    text: view.map(fieldText).filter(Boolean),
    pending: fields.pending(),
    prepare: fields.state,
    /** Per subfield: which kinds of node it was studied from (N3). Absent until something was studied. */
    diversity: Object.fromEntries(diversity(store)),
    /** Per subfield: what separates the learner from the next rung (K5). */
    gaps: Object.fromEntries(view.flatMap((f) => f.subfields).flatMap((s) => {
      const g = gap(s);
      return g ? [[s.id, g]] : [];
    })),
    exams: {
      ready: Object.fromEntries(view.flatMap((f) => f.subfields).map((s) => [s.id, exams.ready(s)])),
      /** The latest exam per subfield (open, being scored, or done). */
      latest: Object.fromEntries([...all].reverse().map((e) => [e.subfieldId, e])),
      calibration: exams.calibration(),
    },
  };
}

/** GET /api/standing — the standing page. */
async function sendStanding(ctx: StandingContext): Promise<void> {
  sendJson(ctx.res, 200, await standingBody(ctx));
  // Best effort, after answering: a read shouldn't fail because the file couldn't be written.
  writeStandingFile(ctx.store, ctx.home).catch(logWriteError);
}

/** POST /api/standing/next-goal — a goal for a subfield's next rung. */
async function startNextRungGoal({ store, home, req, res }: StandingContext): Promise<void> {
  const { subfieldId } = z.strictObject({ subfieldId: z.string().min(1).max(80) }).parse(await readJsonBody(req));
  try {
    const goal = createNextRungGoal(store, subfieldId);
    await writeGoalWorkspace(store, home, goal.id).catch(logWriteError);
    sendJson(res, 201, { goal });
  } catch (err) {
    toHttp(err);
  }
}

/** POST /api/standing/prepare — start sorting what was studied into fields; answered at once, with the page as it is. */
async function prepareStanding(ctx: StandingContext): Promise<void> {
  const config = await loadConfig(ctx.home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  void ctx.fields.prepare(ctx.store.currentLearner()?.id);
  sendJson(ctx.res, 202, await standingBody(ctx));
}

/** POST /api/standing/exams — prepare a standing exam, reporting progress as server-sent events. Leaving the page cancels it. */
async function createExam(ctx: StandingContext): Promise<void> {
  const { exams, home, req, res } = ctx;
  const { subfieldId } = CreateExam.parse(await readJsonBody(req));
  const config = await loadConfig(home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const e = await exams.create(subfieldId, config, true, (p) => send("progress", p), abort.signal);
    send("done", { exam: examView(ctx, e) });
  } catch (err) {
    if (err instanceof CancelledError || abort.signal.aborted) {
      if (!res.writableEnded && !res.destroyed) send("cancelled", {});
    } else if (err instanceof StateError) {
      send("error", { message: err.message });
    } else if (err instanceof ModelCallError) {
      send("error", { message: friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model") });
    } else {
      console.error("[gateway] standing exam failed", err);
      send("error", { message: (err as Error).message || "Couldn't prepare the exam." });
    }
  }
  res.end();
}

/** `/api/standing/exams/:id[/finish|/abandon]`. False when the method isn't one the route takes. */
async function handleOneExam(ctx: StandingContext, method: string, examId: string, action: string | undefined): Promise<boolean> {
  const e = ctx.exams.get(examId);
  if (!action && method === "GET") {
    sendJson(ctx.res, 200, { exam: examView(ctx, e) });
    return true;
  }
  if (action === "finish" && method === "POST") {
    await finishExam(ctx, e);
    return true;
  }
  if (action === "abandon" && method === "POST") {
    sendJson(ctx.res, 200, { exam: examView(ctx, ctx.exams.abandon(e.id)) });
    return true;
  }
  return false;
}

/** POST …/finish — score the exam, and write the workspace of each goal it drew from. */
async function finishExam(ctx: StandingContext, e: ExamRow): Promise<void> {
  const { store, exams, home, res } = ctx;
  const done = await exams.finish(e.id, await loadConfig(home));
  // Evidence landed in each goal the exam drew from.
  const goals = new Set(done.conceptIds.flatMap((id) => {
    try {
      return [store.conceptWithGoal(id).goal.id];
    } catch {
      return [];
    }
  }));
  for (const g of goals) await writeGoalWorkspace(store, home, g).catch(logWriteError);
  sendJson(res, 200, { exam: examView(ctx, done) });
}

/** The transcript keeper wired to the gateway's store and model settings. */
export function createTranscript(store: Store, streamer: Streamer, home: string): Transcript {
  return new Transcript({ store, streamer, config: () => loadConfig(home), log: (m) => console.error(m) });
}

/** Fields wired to the gateway's store and model settings. */
export function createFields(store: Store, streamer: Streamer, home: string): Fields {
  return new Fields({ store, streamer, config: () => loadConfig(home), log: (m) => console.error(m), onDone: () => writeStandingFile(store, home) });
}
