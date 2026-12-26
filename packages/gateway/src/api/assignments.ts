import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { readAssignmentPage } from "../homework/read.ts";
import { ModelCallError, type ModelTarget, type Streamer } from "../models/runtime.ts";
import type { Config } from "../config.ts";
import { visionChain } from "../models/vision.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { withUsage } from "../usage/scope.ts";
import { putPage, getPage, putPdf, getPdf, PAGE_BYTES, pageJpeg, addAssignment, AssignmentPatchSchema, deleteAssignment, getAssignment, listAssignments, MAX_MATERIAL, MAX_QUESTIONS, MAX_WORKING, NewAssignmentSchema, saveWorking, updateAssignment } from "../homework/assignments.ts";
import { answerHomework, askable, homeworkConversation, HomeworkAskSchema, homeworkMessages, homeworkTutorAllowed, NO_HOMEWORK_TUTOR } from "../homework/tutor.ts";
import { openCheckGuard } from "./practice-ask.ts";
import { gradable, GradeAskSchema, gradeHomework, isGrading } from "../homework/grade.ts";
import { graderError } from "./session-context.ts";
import { sendTurnEvents, StopSchema, tutorTurnsFor } from "./tutor-turns.ts";
import { addMadeAssignment, handIn, madeView } from "../homework/made.ts";
import type { Verifier } from "../verify/verifier.ts";
import type { ArtLibrary } from "../art/library.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { conceptsForWorksheet, MakeSchema, NothingMadeError, writeProblems } from "./worksheet-make.ts";
import { MAX_PDF_BYTES } from "../goal/pdf.ts";
import { openEventStream } from "./practice-shared.ts";
import { StateError, type Store } from "../state/store.ts";
import { friendlyModelError } from "./setup.ts";
import { abortOnClose, HttpError, readJsonBody, sendJson } from "./http.ts";

/** A page sent as base64, with room for the rest. */
const PAGE_BODY = Math.ceil(PAGE_BYTES / 3) * 4 + 4096;

/** In bytes: a character is up to 3 in UTF-8 (JSON escapes a newline as 2). */
const ADD_BODY = MAX_MATERIAL * 3 + 10_000;
const PATCH_BODY = (MAX_MATERIAL + MAX_QUESTIONS * MAX_WORKING) * 3 + 50_000;

/**
 * Homework (HW1a): `/api/goals/:id/assignments` (list, `?concept=` for one lesson's; add), `/api/assignments/:id`
 * (read, change, delete), `/api/assignments/:id/questions/:n/working` (the working on one question). HW1b:
 * `/api/goals/:id/assignments/read` (a page's picture read into text; whether one can be), `/api/assignments/:id/pages` (one more page
 * kept) and `/api/assignments/:id/pages/:n` (one, as its JPEG).
 * HW5: `/api/assignments/:id/pdf` (the PDF it was read from: kept, and given back to show as its pages).
 * HW6: `/api/assignments/:id/grade` (an answer to one question, graded and kept).
 * HW2: `/api/assignments/:id/tutor` (each question's conversation and its turn under way), `…/tutor/:key` (ask; the
 * turn is the gateway's, JB1), `…/tutor/:key/stop` and `…/tutor/:key/turns/:n` (follow one).
 */
export async function handleAssignments(deps: AssignmentDeps, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const path = url.pathname;
  const ofGoal = /^\/api\/goals\/([A-Za-z0-9-]+)\/assignments(\/read)?$/.exec(path);
  const one = /^\/api\/assignments\/(\d+)(?:\/questions\/(\d+)\/working)?$/.exec(path);
  const page = /^\/api\/assignments\/(\d+)\/pages(?:\/(\d+))?$/.exec(path);
  const pdf = /^\/api\/assignments\/(\d+)\/pdf$/.exec(path);
  const grade = /^\/api\/assignments\/(\d+)\/grade$/.exec(path);
  const tutor = /^\/api\/assignments\/(\d+)\/tutor(?:\/([A-Za-z0-9:_%-]{1,120})(?:\/(stop|turns\/(\d+)))?)?$/.exec(path);
  const make = /^\/api\/goals\/([A-Za-z0-9-]+)\/assignments\/make$/.exec(path);
  const hand = /^\/api\/assignments\/(\d+)\/hand-in$/.exec(path);
  if (!ofGoal && !one && !page && !pdf && !grade && !tutor && !make && !hand) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Homework isn't available.");
  const method = req.method ?? "GET";
  try {
    const home = deps.home ?? openmenteHome();
    // Whether a page's picture can be read here (HW1b): not known in time, it is offered, and refused if it can't be.
    if (ofGoal?.[2] && method === "GET") {
      const readable = await quickEstimate(async () => {
        const config = await loadConfig(home);
        return !!config.models.primary && (await visionChain(config, "tutor", { openrouter: deps.openrouterPrices })).length > 0;
      });
      sendJson(res, 200, { readable: readable ?? true });
      return true;
    }
    if (ofGoal?.[2]) {
      if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const goalId = store.getGoal(ofGoal[1]!).id;
      const { page: data } = z.strictObject({ page: z.string().max(PAGE_BODY) }).parse(await readJsonBody(req, PAGE_BODY));
      const jpeg = pageJpeg(data);
      const config = await loadConfig(home);
      if (!config.models.primary || !deps.streamer) throw new HttpError(409, "no_model", "Connect a model first.");
      const chain = await visionChain(config, "tutor", { openrouter: deps.openrouterPrices });
      if (!chain.length) throw new HttpError(409, "no_vision", "None of your tutor's models can see pictures. Type or paste the assignment, or choose a model that can.");
      // The page closed, or Stop: the model is stopped too.
      const abort = abortOnClose(res);
      try {
        const read = await withUsage({ goalId }, () => readAssignmentPage({ streamer: deps.streamer!, config, chain, signal: abort.signal, ...(deps.resolve ? { resolve: deps.resolve } : {}) }, jpeg));
        if (!abort.signal.aborted) sendJson(res, 200, read);
      } catch (err) {
        if (abort.signal.aborted) return true;
        if (err instanceof ModelCallError) throw new HttpError(502, "model", friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model"));
        throw new HttpError(502, "not_read", (err as Error).message);
      }
      return true;
    }
    if (make && method === "POST") {
      await makeAssignment(deps, store, home, req, res, make[1]!);
      return true;
    }
    if (grade && method === "POST") {
      const id = Number(grade[1]);
      const { key, answer } = GradeAskSchema.parse(await readJsonBody(req, MAX_WORKING * 3 + 1000));
      openCheckGuard(store, store.getGoal(gradable(store, id, key).assignment.goalId), false);
      const config = await loadConfig(home);
      if (!config.models.primary || !deps.streamer) throw new HttpError(409, "no_model", "Connect a model first.");
      const llm = { streamer: deps.streamer, config, ...(deps.resolve ? { resolve: deps.resolve } : {}) };
      const graded = await gradeHomework(llm, store, id, key, answer).catch((err: unknown) => {
        if (err instanceof StateError) throw err;
        graderError(err);
      });
      sendJson(res, 200, { grade: graded });
      return true;
    }
    if (hand && method === "POST") {
      await readJsonBody(req);
      const a = handIn(store, Number(hand[1]));
      await writeGoalWorkspace(store, home, a.goalId);
      sendJson(res, 200, { assignment: a, ...madeView(store, a) });
      return true;
    }
    if (ofGoal) {
      const goalId = store.getGoal(ofGoal[1]!).id;
      if (method === "GET") {
        sendJson(res, 200, { assignments: listAssignments(store, goalId, url.searchParams.get("concept") || null) });
        return true;
      }
      if (method === "POST") {
        const input = NewAssignmentSchema.parse(await readJsonBody(req, ADD_BODY));
        sendJson(res, 201, { assignment: addAssignment(store, goalId, input) });
        return true;
      }
    } else if (tutor) {
      if (await tutorRoutes(deps, store, home, req, res, { id: Number(tutor[1]), key: tutor[2], action: tutor[3], turn: Number(tutor[4]) })) return true;
    } else if (page) {
      const id = Number(page[1]);
      if (page[2] === undefined && method === "POST") {
        const { position, data } = z.strictObject({ position: z.number().int().min(0), data: z.string().max(PAGE_BODY) }).parse(await readJsonBody(req, PAGE_BODY));
        sendJson(res, 201, { pages: putPage(store, id, position, pageJpeg(data)) });
        return true;
      }
      if (page[2] !== undefined && method === "GET") {
        const jpeg = getPage(store, id, Number(page[2]));
        res.writeHead(200, { "content-type": "image/jpeg", "content-length": jpeg.length, /* A deleted assignment's number is given again: never kept. */ "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" });
        res.end(jpeg);
        return true;
      }
    } else if (pdf) {
      const id = Number(pdf[1]);
      if (method === "PUT") {
        const { data } = z.strictObject({ data: z.string().min(1).max(Math.ceil(MAX_PDF_BYTES * 1.4)) }).parse(await readJsonBody(req, Math.ceil(MAX_PDF_BYTES * 1.5)));
        putPdf(store, id, data);
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (method === "GET") {
        const bytes = getPdf(store, id);
        res.writeHead(200, { "content-type": "application/pdf", "content-length": bytes.length, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" });
        res.end(bytes);
        return true;
      }
    } else if (one) {
      const id = Number(one[1]);
      if (one[2] !== undefined) {
        if (method === "PUT") {
          const { working } = z.strictObject({ working: z.string().max(MAX_WORKING) }).parse(await readJsonBody(req, MAX_WORKING * 3 + 1000));
          saveWorking(store, id, Number(one[2]), working);
          sendJson(res, 200, { ok: true });
          return true;
        }
      } else if (method === "GET") {
        const a = getAssignment(store, id);
        sendJson(res, 200, { assignment: a, ...(a.made ? madeView(store, a) : {}) });
        return true;
      } else if (method === "PATCH") {
        const patch = AssignmentPatchSchema.parse(await readJsonBody(req, PATCH_BODY));
        // A reply under way is kept with the question it was asked about.
        const turns = tutorTurnsFor(store);
        if (patch.questions && getAssignment(store, id).questionList.some((q) => turns.busy(homeworkConversation(id, q.key)))) throw new HttpError(409, "tutor_busy", "The tutor is still answering a question of this assignment. Save the questions once it has.");
        if (patch.questions && isGrading(store, id)) throw new HttpError(409, "grading", "An answer of this assignment is still being graded. Save the questions once it has been.");
        sendJson(res, 200, { assignment: updateAssignment(store, id, patch) });
        return true;
      } else if (method === "DELETE") {
        for (const q of getAssignment(store, id).questionList) tutorTurnsFor(store).stop(homeworkConversation(id, q.key));
        deleteAssignment(store, id);
        sendJson(res, 200, { ok: true });
        return true;
      }
    }
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : err.code === "invalid" ? 400 : 409, err.code, err.message);
    throw err;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}

interface AssignmentDeps {
  store?: Store;
  home?: string;
  streamer?: Streamer;
  openrouterPrices?: OpenRouterPrices;
  resolve?: (ref: string, config: Config) => Promise<ModelTarget>;
  verifier?: Verifier;
  art?: ArtLibrary;
}

/** What an assignment the app makes is asked for (HW3): as a worksheet is, with its due date and the lesson it is for. */
const MakeAssignmentSchema = MakeSchema.extend({ due: NewAssignmentSchema.shape.due, conceptId: z.string().max(64).nullish() });

/** `POST /api/goals/:slug/assignments/make` (HW3): proved problems written as a worksheet's are, streamed as they are made. */
async function makeAssignment(deps: AssignmentDeps, store: Store, home: string, req: IncomingMessage, res: ServerResponse, slug: string): Promise<void> {
  const { due, conceptId, ...body } = MakeAssignmentSchema.parse(await readJsonBody(req));
  const goal = store.getGoal(slug);
  if (!deps.streamer) throw new HttpError(503, "unavailable", "Problems can't be made here.");
  const worksheetDeps = { store, home, streamer: deps.streamer, verifier: deps.verifier, art: deps.art };
  const concepts = conceptsForWorksheet(worksheetDeps, goal, body);
  if (conceptId && !store.concepts(goal.id).some((c) => c.id === conceptId)) throw new HttpError(404, "not_found", "That lesson isn't in this goal.");
  const config = await loadConfig(home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  const { send, abort } = openEventStream(res);
  try {
    const built = await writeProblems(worksheetDeps, { goal, config, body, onProgress: (p) => send("progress", p), signal: abort.signal }, concepts);
    if (!abort.signal.aborted) {
      if (!built.made.length) throw new NothingMadeError();
      const title = body.title?.trim() || (concepts.length === 1 ? concepts[0]!.title : `${concepts[0]!.title} and ${concepts.length - 1} more`);
      const a = addMadeAssignment(store, goal.id, { title, due: due ?? null, conceptId: conceptId ?? null }, built.made);
      await writeGoalWorkspace(store, home, goal.id);
      send("done", { assignment: a, asked: body.count, rejected: built.rejected });
    }
  } catch (err) {
    if (!abort.signal.aborted) send("error", { message: err instanceof ModelCallError ? friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model") : err instanceof NothingMadeError ? "No problems could be made just now. Try again." : "Couldn't make the assignment." });
  }
  res.end();
}

/** What the page is told when the homework tutor's turn fails. */
function tutorError(err: unknown): string {
  if (err instanceof ModelCallError) return friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model");
  if (err instanceof StateError || err instanceof HttpError) return err.message;
  return "The reply couldn't be written and checked, so it isn't shown. Ask again.";
}

/** The homework tutor's routes (HW2). False: the method doesn't fit the path. */
async function tutorRoutes(deps: AssignmentDeps, store: Store, home: string, req: IncomingMessage, res: ServerResponse, at: { id: number; key: string | undefined; action: string | undefined; turn: number }): Promise<boolean> {
  const { id, action } = at;
  const turns = tutorTurnsFor(store);
  const assignment = getAssignment(store, id);
  if (at.key === undefined) {
    if (req.method !== "GET") return false;
    const allowed = homeworkTutorAllowed(store.getGoal(assignment.goalId));
    const under = assignment.questionList.flatMap((q) => {
      const turn = turns.current(homeworkConversation(id, q.key));
      return turn ? [[q.key, turn] as const] : [];
    });
    sendJson(res, 200, { refused: allowed ? null : NO_HOMEWORK_TUTOR, messages: homeworkMessages(store, id), turns: Object.fromEntries(under) });
    return true;
  }
  let key: string;
  try {
    key = decodeURIComponent(at.key);
  } catch {
    throw new HttpError(404, "not_found", "That question isn't in the assignment.");
  }
  const conversation = homeworkConversation(id, key);
  if (action === "stop" && req.method === "POST") {
    sendJson(res, 200, { stopped: turns.stop(conversation, StopSchema.parse(await readJsonBody(req))) });
    return true;
  }
  if (action?.startsWith("turns/") && req.method === "GET") {
    await sendTurnEvents(res, turns, turns.find(conversation, at.turn), turns.endOf(conversation, at.turn));
    return true;
  }
  if (action || req.method !== "POST") return false;
  const ask = HomeworkAskSchema.parse(await readJsonBody(req, MAX_WORKING * 3 + 30_000));
  askable(store, id, key);
  const config = await loadConfig(home);
  if (!config.models.primary || !deps.streamer) throw new HttpError(409, "no_model", "Connect a model first.");
  const tutorDeps = { streamer: deps.streamer, config, ...(deps.resolve ? { resolve: deps.resolve } : {}), ...(deps.openrouterPrices ? { openrouter: deps.openrouterPrices } : {}) };
  const info = { goalId: assignment.goalId, kind: "reply" as const, asked: ask.question, quote: ask.drill ?? null, sourceId: null, messageId: null, key: ask.key ?? null };
  const running = turns.start(conversation, info, (run) => answerHomework(tutorDeps, store, id, key, ask, run), tutorError);
  await sendTurnEvents(res, turns, running);
  return true;
}
