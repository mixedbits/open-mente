import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome, type Config } from "../config.ts";
import { FIGURE_HELP_TOKENS, FIGURE_RULE_TOKENS } from "../draw/figure-rule.ts";
import { addSource, deleteSource, SourceInputSchema } from "../library/library.ts";
import { resolveProvider } from "../models/providers.ts";
import { withBuildRecord } from "../models/build-record.ts";
import { UNREADABLE_AFTER_EDIT, type ChosenPrompt } from "../models/chosen-prompt.ts";
import { parseModelRef } from "../models/refs.ts";
import { chainFor, ModelCallError, type Streamer } from "../models/runtime.ts";
import { startedFrom, startSuggestedGoal } from "../session/suggested.ts";
import { copySpaceSections, MAP_CHARS, recommendation, recommendGoals, sectionPlaces, sectionsDocument } from "../space/recommend.ts";
import { UnreadableReplyError } from "../session/llm.ts";
import { askedQuestion, askTutor, CHECK_CHARS, checkUnderstanding, citeReply, makeHeldChange, makeOfferedChange, offeredChange, undoHeldChange, undoReplyChange, clearSpaceMessages, archivedSpace, archivedSpaceMessages, archiveSpace, deleteArchivedSpace, goalsSuggestedIn, unarchiveSpace, hasPages, PAGE_TEXT_TOKENS, PAGE_TOKENS, SELECTION_CHARS, SPACE_QUESTION_CHARS, CITATIONS_OUTPUT, spaceMessages, TUTOR_CHARS, TUTOR_RESERVE_TOKENS } from "../space/tutor.ts";
import { addFromLink, pastedBlocks, pdfBlocks, readHandedPage, ReaderError, readLink, sameLink, saveSnapshot, type Fetch, type ReadPage } from "../library/reader.ts";
import { chooseDepth, DEPTH_INFO, DEPTHS, markSpace, orderMaterial, planningChars, setMaterialParent as saveMaterialParent, spaceMaterial, spaceWithLink } from "../space/space.ts";
import { keepRecord } from "../state/build-records.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { DEFAULT_PROFILES, estimateCalls, estimatePlan, estimateSession, type EstimateContext, type Part } from "../usage/estimate.ts";
import { billedTokens, cachedUntil, chooseWhole, copyTokenLimit, tokensOf, tutorCopy, writesCache, type TutorCopy } from "../space/copy.ts";
import { DRAWING_OUTPUT_TOKENS, figureLooks, quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { withUsage } from "../usage/scope.ts";
import { downloadPdf } from "../course/resources.ts";
import { saveSpacePdf } from "../course/documents.ts";
import { MAX_PDF_BYTES } from "../goal/pdf.ts";
import { HttpError, pdfOf, readJsonBody, sendJson } from "./http.ts";
import { sendTurnEvents, spaceConversation, StopSchema, tutorTurnsFor, TurnKeySchema, type TurnEvent } from "./tutor-turns.ts";
import { PROMPT_BODY_MAX, PromptChoiceSchema, resolvePromptChoice } from "./prompts.ts";
import { MAX_PAGE_BODY } from "./library.ts";
import { friendlyModelError } from "./setup.ts";
import { learnerLinkFetch } from "../net/egress.ts";

/** How well the learner wants to understand it (D66): chosen when the space is made, changed from its page. */
const depth = z.enum(DEPTHS).optional();
/** What a PDF hid on its pages, left out of its text when it was read (PI1): kept for the learner to read, never for a tutor. */
const leftOut = z.array(z.string().max(1000)).max(500).optional();
/** The PDF that text was read from (PD1), base64, and the text of each of its pages: kept, to be read as its pages. */
const pdf = z.strictObject({ data: z.string().min(1).max(Math.ceil(MAX_PDF_BYTES * 1.4)), pages: z.array(z.string().max(20_000)).min(1).max(2000) }).optional();
const folderId = z.uuid().optional();
const NewSpaceSchema = z.union([
  // A link: the page is downloaded and its readable text kept (RD1a).
  z.strictObject({ url: z.string().trim().min(1).max(2000), depth, folderId }),
  // A document read on the learner's side (a PDF or text file): its text, and what to call it.
  z.strictObject({ title: z.string().trim().min(2).max(300), text: z.string().trim().max(600_000), leftOut, pdf, depth, folderId })
    // A scan has none (PD2): the page says which PDFs are.
    .refine((d) => (d.pdf && !d.text) || d.text.length >= 400, "That document has too little text to study."),
]);
/** What a request adding material may hold: a PDF's bytes and its text, or a handed page. */
const MAX_MATERIAL_BODY = Math.ceil(MAX_PDF_BYTES * 1.5) + MAX_PAGE_BODY;
/** A page as the desktop app's window has it (OV5): only its pictures and styles are downloaded. */
const HandedPageSchema = z.strictObject({ url: z.string().trim().min(1).max(2000), html: z.string().min(1), depth, folderId });

/** The most a page's picture may be, in base64, as with a lesson's question (GU3b). */
const PICTURE_MAX = 3_000_000;

/** What a change to the copy was priced as when its cost was shown (RT6): it is made only as priced. */
const PricedSchema = z.strictObject({ sourceId: z.number().int(), at: z.number().int().min(0).max(1_000_000).nullable(), scope: z.string().max(400), calls: z.number().int().min(1), copies: z.number().int().min(0) });

/** A turn with the tutor: a question, a selected passage to ask about, or a passage to have explained simply. */
const TutorSchema = z
  .strictObject({
    question: z.string().trim().min(2).max(SPACE_QUESTION_CHARS).optional(),
    selection: z.strictObject({ sourceId: z.number().int(), text: z.string().trim().min(3).max(SELECTION_CHARS) }).optional(),
    explain: z.boolean().optional(),
    /** The document open beside the tutor, and the block of it at the top of the learner's view (RT1). */
    reading: z
      .strictObject({
        sourceId: z.number().int(),
        block: z.number().int().min(0).max(1_000_000).optional(),
        /** Its PDF's page on screen (PD1), and that page as a picture, a JPEG in base64, when the question is about what it shows. */
        page: z.number().int().min(1).max(100_000).optional(),
        picture: z.string().max(PICTURE_MAX).regex(/^[A-Za-z0-9+/]+=*$/).optional(),
      })
      .optional(),
    /** The question's cost shown included a change to the copy, priced as this (RT6): one the tutor takes it to ask for is made at once. */
    mayChange: PricedSchema.optional(),
    /** Send the reply sentence by sentence as it is written (server-sent events), not whole at the end. */
    stream: z.boolean().optional(),
    /** The page's name for the turn (JB1): Stop names it so before the page knows its id. */
    key: TurnKeySchema.optional(),
  })
  .refine((v) => !!v.question || !!v.selection, "Ask a question, or select a passage to ask about.")
  .refine((v) => !v.explain || (!!v.selection && !v.question), "To have a passage explained, select it and ask nothing else.");

export interface SpaceApiDeps {
  store?: Store;
  home?: string;
  streamer: Streamer;
  fetchPage?: Fetch;
  openrouterPrices?: OpenRouterPrices;
}

/** What every route here works with: resolved once by `handleSpace`. */
interface SpaceContext {
  deps: SpaceApiDeps;
  store: Store;
  home: string;
  req: IncomingMessage;
  res: ServerResponse;
}

type NewSpace = z.infer<typeof NewSpaceSchema> | z.infer<typeof HandedPageSchema>;

/**
 * Research spaces (RS1): `POST /api/spaces` (from a link or a document's text; no model is called), `POST /api/spaces/pdf`
 * (PD2: the PDF at a link, for the page to read and send as a file),
 * `GET /api/goals/:id/space` (the material's map, the depths with their estimates, the model that
 * would do the work), `POST /api/goals/:id/space/depth`, `POST /api/goals/:id/space/order` (its materials in the learner's order), and `/api/goals/:id/space/tutor` (RN2: the
 * conversation with the tutor beside the document — GET it, POST a question, DELETE to start over; `POST …/tutor/archive`: put it away and begin a new one (AR3); `GET`,
 * `POST` and `DELETE` of `…/tutor/archive/:at`: read one put away, go on with it, delete it), and
 * `GET /api/goals/:id/space/ask?open=<sourceId>` (RT1: what a question about the open document costs, and how it reads it;
 * RT7: and **Sources** on an answer), `POST /api/goals/:id/space/reads` (RT9: a long document read whole, or in parts), and `POST /api/goals/:id/space/tutor/:message/sources` (RT7); a reply's change to
 * the copy (RT6): `POST …/tutor/:message/change` (made as priced) and `…/undo`. A question and a change are turns the
 * gateway runs to the end whatever the page does (JB1): `GET …/tutor/turn` (the one under way, or the last that failed),
 * `GET …/tutor/turns/:id` (its events so far and the rest, as server-sent events), `POST …/tutor/stop` (Stop).
 * Also `/api/goals/:id/suggested-goals`, for any goal: the goals its tutor suggested that were started, and
 * `PUT /api/goals/:id/space/material/:sourceId/parent` to file a material under one parent material (RF5).
 */
export async function handleSpace(deps: SpaceApiDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const one = /^\/api\/goals\/([A-Za-z0-9-]+)\/space(\/depth|\/material|\/order|\/tutor|\/tutor\/turn|\/tutor\/stop|\/goals|\/ask|\/reads)?$/.exec(path);
  const turn = /^\/api\/goals\/([A-Za-z0-9-]+)\/space\/tutor\/turns\/(\d+)$/.exec(path);
  const check = /^\/api\/goals\/([A-Za-z0-9-]+)\/space\/tutor\/(\d+)\/(check|change|undo)$/.exec(path);
  const sources = /^\/api\/goals\/([A-Za-z0-9-]+)\/space\/tutor\/(\d+)\/sources$/.exec(path);
  const held = /^\/api\/goals\/([A-Za-z0-9-]+)\/space\/tutor\/(\d+)\/held(\/undo)?$/.exec(path);
  const archive = /^\/api\/goals\/([A-Za-z0-9-]+)\/space\/tutor\/archive(?:\/((?:[0-9TZ.-]|:|%3A){20,40}))?$/.exec(path);
  const suggested = /^\/api\/goals\/([A-Za-z0-9-]+)\/suggested-goals$/.exec(path);
  const materialParent = /^\/api\/goals\/([A-Za-z0-9-]+)\/space\/material\/(\d+)\/parent$/.exec(path);
  if (path !== "/api/spaces" && path !== "/api/spaces/pdf" && !one && !suggested && !check && !sources && !turn && !held && !archive && !materialParent) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Research spaces aren't available.");
  const ctx: SpaceContext = { deps, store, home: deps.home ?? openmenteHome(), req, res };
  const method = req.method ?? "GET";
  try {
    if (path === "/api/spaces/pdf" && method === "POST") {
      const { url } = z.strictObject({ url: z.string().trim().min(1).max(2000) }).parse(await readJsonBody(req));
      const file = await downloadPdf(url, learnerLinkFetch(req, deps.fetchPage));
      res.writeHead(200, { "content-type": "application/pdf", "content-length": file.bytes.length, "x-resource-url": new URL(file.url).href, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(file.bytes);
      return true;
    }
    if (path === "/api/spaces" && method === "POST") {
      await createSpace(ctx);
      return true;
    }
    if (suggested && (await handleSuggestedGoals(ctx, method, suggested[1]!))) return true;
    if (materialParent && method === "PUT") {
      const goal = spaceGoal(store, materialParent[1]!);
      const { parentId } = z.strictObject({ parentId: z.number().int().nullable() }).parse(await readJsonBody(req));
      saveMaterialParent(store, goal.id, Number(materialParent[2]), parentId);
      sendJson(res, 200, { material: spaceMaterial(store, goal.id) });
      return true;
    }
    if (check?.[3] === "check" && method === "POST") {
      await checkTutorReply(ctx, check[1]!, Number(check[2]));
      return true;
    }
    if (check?.[3] === "change" && method === "POST") {
      await makeReplyChange(ctx, check[1]!, Number(check[2]));
      return true;
    }
    if (check?.[3] === "undo" && method === "POST") {
      undoReplyChangeRoute(ctx, check[1]!, Number(check[2]));
      return true;
    }
    if (held && method === "POST") {
      heldChangeRoute(ctx, held[1]!, Number(held[2]), held[3] !== undefined);
      return true;
    }
    if (sources && method === "POST") {
      await sourcesForReply(ctx, sources[1]!, Number(sources[2]));
      return true;
    }
    if (archive && (await archiveRoute(ctx, method, archive[1]!, archive[2] && decodeURIComponent(archive[2])))) return true;
    if (turn && method === "GET") {
      await followTurn(ctx, turn[1]!, Number(turn[2]));
      return true;
    }
    if (one && (await handleOneSpace(ctx, method, one[1]!, one[2]))) return true;
  } catch (err) {
    throw asHttpError(err);
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}

/** The routes under `/api/goals/:id/space`. False when the method isn't one the route takes. */
async function handleOneSpace(ctx: SpaceContext, method: string, goalId: string, sub: string | undefined): Promise<boolean> {
  const goal = spaceGoal(ctx.store, goalId);
  if (!sub && method === "GET") await sendSpace(ctx, goal);
  else if (sub === "/material" && method === "POST") await addMaterial(ctx, goal);
  else if (sub === "/order" && method === "POST") await reorderMaterial(ctx, goal);
  else if (sub === "/ask" && method === "GET") await sendAskEstimate(ctx, goal);
  else if (sub === "/reads" && method === "POST") await chooseReads(ctx, goal);
  else if (sub === "/tutor" && method === "GET") sendTutorMessages(ctx, goal);
  else if (sub === "/tutor" && method === "DELETE") await clearTutorMessages(ctx, goal);
  else if (sub === "/tutor" && method === "POST") await askTheTutor(ctx, goal);
  else if (sub === "/tutor/turn" && method === "GET") sendJson(ctx.res, 200, { turn: tutorTurnsFor(ctx.store).current(spaceConversation(goal.id)) });
  else if (sub === "/tutor/stop" && method === "POST") await stopTurn(ctx, goal);
  else if (sub === "/goals" && method === "GET") await sendSpaceGoals(ctx, goal, 200);
  else if (sub === "/goals" && method === "POST") await recommendSpaceGoals(ctx, goal);
  else if (sub === "/depth" && method === "POST") await changeDepth(ctx, goal);
  else return false;
  return true;
}

/** The goal, which must be a research space. */
function spaceGoal(store: Store, goalId: string): Goal {
  const goal = store.getGoal(goalId);
  if (!goal.space) throw new HttpError(404, "not_found", "This goal isn't a research space.");
  return goal;
}

/** What a failure in any of these routes is answered with. */
function asHttpError(err: unknown): unknown {
  if (err instanceof ReaderError) return new HttpError(422, "unreadable", err.message);
  if (err instanceof StateError) return new HttpError(stateErrorStatus(err.code), err.code, err.message);
  if (err instanceof ModelCallError) return new HttpError(502, "model", friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model"));
  if (err instanceof Error && /reply couldn't be used/.test(err.message)) return new HttpError(502, "model", `${err.message} Try again.`);
  return err;
}

function stateErrorStatus(code: StateError["code"]): number {
  if (code === "not_found") return 404;
  if (code === "invalid") return 400;
  return 409;
}

/** The saved settings, which must name a model. */
async function configWithModel(home: string): Promise<Config> {
  const config = await loadConfig(home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  return config;
}

/** Whether every one of these models runs on this computer. */
function allLocal(refs: string[]): boolean {
  return refs.every((m) => resolveProvider(m.split("/")[0] ?? "")?.kind === "local");
}

/** POST /api/spaces — a space from a link or a document's text. No model is called. */
async function createSpace({ deps, store, home, req, res }: SpaceContext): Promise<void> {
  const body = z.union([HandedPageSchema, NewSpaceSchema]).parse(await readJsonBody(req, MAX_MATERIAL_BODY));
  // The same link again is the space you already have, not a second one.
  const already = "url" in body ? spaceWithLink(store, sameLink, body.url) : null;
  if (already) {
    sendJson(res, 200, { slug: already.slug, existing: true });
    return;
  }
  // For the learner being shown when it was asked for (the page takes a while to read: they may have switched meanwhile).
  const profile = store.currentLearner();
  if (!profile) throw new HttpError(409, "profile_required", "Set up your profile first.");
  // The page is read before anything is created: a link that can't be read leaves nothing behind.
  const file = "pdf" in body && body.pdf ? pdfOf(body.pdf.data) : null;
  const { article, images, original, url } = await readNewSpace(body, learnerLinkFetch(req, deps.fetchPage));
  // Never more than the learner's study times add up to (rounded down to the half hour).
  const weekly = Math.floor((profile.slots.reduce((n, s) => n + s.minutes, 0) / 60) * 2) / 2;
  const { slug, goalId, sourceId } = store.db.tx(() => {
    const goal = store.createGoal({
      learnerId: profile.id,
      kind: "competence",
      statement: `Understand "${article.title.slice(0, 180)}"`,
      weeklyHours: weekly > 0 ? weekly : 3,
      targetLevel: DEPTH_INFO.conversational.target,
      mode: "relaxed",
      language: profile.language,
    });
    const space = markSpace(store, goal.id);
    if (body.depth) chooseDepth(store, space, body.depth);
    if (body.folderId) store.moveResearchSpace(goal.id, body.folderId, profile.id);
    const source = addSource(store, goal.id, SourceInputSchema.parse({ kind: url ? "site" : "text", title: sourceTitle(article.title), url: url ? new URL(url).toString() : null, concepts: [] }));
    saveSnapshot(store, source.id, article, url ? "link" : "paste", url, new Date(), images, original);
    return { slug: goal.slug, goalId: goal.id, sourceId: source.id };
  });
  if (file && "pdf" in body) {
    await saveSpacePdf(store, home, goalId, sourceId, { title: article.title, pages: pagesOf(body) }, file, new Date()).catch((err: unknown) => {
      // Its file couldn't be kept: nothing is, so trying again makes no second space.
      store.deleteGoal(goalId);
      throw err;
    });
  }
  await writeGoalWorkspace(store, home, store.getGoal(slug).id);
  sendJson(res, 201, { slug });
}

/** A PDF sent with no text (PD2). What little is on its pages (a scanner's stamp) isn't kept as their text. */
const isScan = (doc: { text: string; pdf?: unknown }): boolean => !!doc.pdf && !doc.text;
const pagesOf = (doc: { text: string; pdf?: { pages: string[] } | undefined }): string[] => (isScan(doc) ? doc.pdf!.pages.map(() => "") : doc.pdf!.pages);

/** What a new space is made from: the page at its link, or the text it was given. */
async function readNewSpace(body: NewSpace, fetchPageImpl: Fetch): Promise<ReadPage & { url: string | null }> {
  if (!("url" in body)) {
    const article = { title: body.title, byline: null, site: null, published: null, blocks: body.pdf ? pdfBlocks(body.text) : pastedBlocks(body.text), leftOut: body.leftOut, scan: isScan(body) };
    return { article, images: [], original: null, url: null };
  }
  const page = "html" in body ? await readHandedPage(body.html, body.url, fetchPageImpl) : await readLink(body.url, fetchPageImpl);
  return { ...page, url: body.url };
}

/** A source's title is at least two characters long, and at most 300. */
function sourceTitle(title: string): string {
  if (title.length >= 2) return title.slice(0, 300);
  return `Document: ${title}`.slice(0, 300);
}

/**
 * /api/goals/:id/suggested-goals — goals this goal's (or space's) tutor suggested and the learner
 * started (D67): list them, or start one. False when the method is neither.
 */
async function handleSuggestedGoals(ctx: SpaceContext, method: string, goalId: string): Promise<boolean> {
  const from = ctx.store.getGoal(goalId);
  if (method === "GET") {
    sendJson(ctx.res, 200, { started: startedFrom(ctx.store, from.id) });
    return true;
  }
  if (method === "POST") {
    await startSuggested(ctx, from);
    return true;
  }
  return false;
}

/** POST /suggested-goals — start a suggested goal. An ordinary goal is made; no model is called. */
async function startSuggested({ store, home, req, res }: SpaceContext, from: Goal): Promise<void> {
  const { sections, ...suggestion } = z
    .strictObject({ title: z.string().trim().min(3).max(120), why: z.string().trim().max(300).default(""), /** From a space's recommended goals: the sections it names become the goal's document. */ sections: z.array(z.string().trim().max(300)).max(8).optional() })
    .parse(await readJsonBody(req));
  const fromSections = !!from.space && !!sections?.length;
  // The sections are the goal's document (what its roadmap is planned from), and the space's copy of them one of its resources (what its lessons cite, RN3c).
  const document = fromSections ? sectionsDocument(store, from.id, sections!) : null;
  const copySections = fromSections ? (g: { id: string }) => void copySpaceSections(store, from.id, g.id, sections!) : undefined;
  const goal = startSuggestedGoal(store, from, suggestion, document, copySections);
  await writeGoalWorkspace(store, home, goal.id);
  sendJson(res, 201, { slug: goal.slug, started: startedFrom(store, from.id) });
}

/** POST /space/tutor/:message/check — explain a tutor reply back and have that checked (RN2b). The grader is the only thing called. */
async function checkTutorReply({ deps, store, home, req, res }: SpaceContext, goalId: string, messageId: number): Promise<void> {
  const goal = spaceGoal(store, goalId);
  const { explanation } = z.strictObject({ explanation: z.string().trim().min(20, "Explain it in a sentence or two at least.").max(CHECK_CHARS) }).parse(await readJsonBody(req));
  const config = await configWithModel(home);
  const message = await withUsage({ goalId: goal.id }, () => checkUnderstanding({ streamer: deps.streamer, config }, store, goal, messageId, explanation));
  await writeGoalWorkspace(store, home, goal.id);
  sendJson(res, 200, { message });
}

/**
 * POST /space/tutor/:message/change — make the change to the copy a reply offered, as its cost was shown beside it
 * (RT6). It is a turn of the conversation (JB1): made after the one under way, if any, and to the end if the page goes;
 * Stop (`POST …/tutor/stop`) aborts its call. Answered with the reply as it is then, when the page is still there.
 */
async function makeReplyChange({ deps, store, home, req, res }: SpaceContext, goalId: string, messageId: number): Promise<void> {
  const goal = spaceGoal(store, goalId);
  const { priced, key } = z.strictObject({ priced: PricedSchema, key: TurnKeySchema.optional() }).parse(await readJsonBody(req));
  const config = await configWithModel(home);
  const change = offeredChange(store, goal, messageId);
  const turns = tutorTurnsFor(store);
  const info = { goalId: goal.id, kind: "change" as const, asked: change.request, quote: null, sourceId: change.sourceId, messageId, key: key ?? null };
  const running = turns.start(spaceConversation(goal.id), info, async (run) => {
    run.changing();
    try {
      const message = await withUsage({ goalId: goal.id }, () => makeOfferedChange({ streamer: deps.streamer, config, signal: run.signal, openrouter: deps.openrouterPrices }, store, goal, messageId, priced));
      run.emit("done", { message });
    } catch (err) {
      // Made already (another window), or no longer as priced: refused, nothing spent.
      if (!(err instanceof StateError)) throw err;
      run.emit("refused", { message: err.message });
    }
  }, changeErrorMessage);
  const end = running ? await running.ended : { event: "stopped", data: {} };
  if (res.destroyed) return;
  sendChangeEnd(res, end);
}

/** How an offered change ended, as its request is answered: the reply, or why it wasn't made (as a route's error is). */
function sendChangeEnd(res: ServerResponse, end: TurnEvent): void {
  if (end.event === "done") return sendJson(res, 200, end.data);
  if (end.event === "stopped") return sendJson(res, 409, { ok: false, error: "stopped", message: "Stopped." });
  const { message } = end.data as { message: string };
  if (end.event === "refused") return sendJson(res, 409, { ok: false, error: "conflict", message });
  sendJson(res, 502, { ok: false, error: "model", message });
}

/** Why a change couldn't be made, as the page says it. */
function changeErrorMessage(err: unknown): string {
  const http = asHttpError(err);
  if (http instanceof Error) return http.message;
  return "The change couldn't be made.";
}

/** GET /space/tutor/turns/:id — a turn's events so far, then the rest, for a page that came back to it (JB1). */
async function followTurn({ store, res }: SpaceContext, goalId: string, turnId: number): Promise<void> {
  const goal = spaceGoal(store, goalId);
  const turns = tutorTurnsFor(store);
  const conversation = spaceConversation(goal.id);
  await sendTurnEvents(res, turns, turns.find(conversation, turnId), turns.endOf(conversation, turnId));
}

/** POST /space/tutor/stop — Stop (TS1): the turn under way here, and any waiting, are stopped; nothing of them is kept. */
async function stopTurn({ store, req, res }: SpaceContext, goal: Goal): Promise<void> {
  const which = StopSchema.parse(await readJsonBody(req));
  sendJson(res, 200, { stopped: tutorTurnsFor(store).stop(spaceConversation(goal.id), which) });
}

/** POST /space/tutor/:message/undo — undo the change a reply made (RT6); the reply keeps that it was undone. */
function undoReplyChangeRoute({ store, res }: SpaceContext, goalId: string, messageId: number): void {
  const goal = spaceGoal(store, goalId);
  sendJson(res, 200, { message: undoReplyChange(store, goal, messageId) });
}

export const WAIT_FOR_TURN = "Wait for the current request to finish, then make these.";

/**
 * POST /space/tutor/:message/held — **Make it** on the changes a reply held back (PI2), with no call; …/held/undo takes
 * them back. The reply comes back with what they did, or that they expired as the copy changed since.
 */
function heldChangeRoute({ store, res }: SpaceContext, goalId: string, messageId: number, undo: boolean): void {
  const goal = spaceGoal(store, goalId);
  // A turn under way may be changing the copy: what was held waits for it, rather than expiring under it.
  if (!undo && tutorTurnsFor(store).busy(spaceConversation(goal.id))) throw new StateError("conflict", WAIT_FOR_TURN);
  const message = undo ? undoHeldChange(store, goal, messageId) : makeHeldChange(store, goal, messageId);
  sendJson(res, 200, { message });
}

/** POST /space/tutor/:message/sources { open? } — **Sources** on a tutor answer (RT7): one call, for that answer's quotes. */
async function sourcesForReply({ deps, store, home, req, res }: SpaceContext, goalId: string, messageId: number): Promise<void> {
  const goal = spaceGoal(store, goalId);
  const { open } = z.strictObject({ open: z.number().int().optional() }).parse(await readJsonBody(req));
  const config = await configWithModel(home);
  const { message, found } = await withUsage({ goalId: goal.id }, () => citeReply({ streamer: deps.streamer, config, openrouter: deps.openrouterPrices }, store, goal, messageId, open ?? null));
  sendJson(res, 200, { message, found });
}

/** GET /space — the material's map, the depths with their estimates, and the models that would do the work. */
async function sendSpace({ deps, store, home, res }: SpaceContext, goal: Goal): Promise<void> {
  const config = await loadConfig(home);
  // Every model the work can reach: the planner, the tutor and the grader, with what each falls back to.
  const models = [...new Set((["planner", "tutor", "grader", "drill"] as const).flatMap((role) => chainFor(config, role)))];
  const model = models[0] ?? null;
  const estimates = model ? await spaceEstimates({ db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices }, store, goal) : null;
  const tutors = chainFor(config, "tutor");
  sendJson(res, 200, {
    // The tutor answers questions about the material: it, not the planner, is who the passages go to.
    ask: tutors[0] ? { estimate: estimates?.ask ?? null, model: tutors[0], local: allLocal(tutors) } : null,
    // What "Check my understanding" on a reply costs.
    check: model ? { estimate: estimates?.check ?? null } : null,
    material: spaceMaterial(store, goal.id),
    depth: goal.depth ?? null,
    depths: DEPTHS.map((d) => {
      const { rule: _rule, ...info } = DEPTH_INFO[d];
      const e = estimates?.depths?.find((x) => x.depth === d);
      return { ...info, estimate: e ? { plan: e.plan, sessions: e.sessions } : null };
    }),
    // Which models do the work, and whether what they read leaves this computer: only when every one of them runs here.
    model: model ? { ref: model, refs: models, local: allLocal(models) } : null,
  });
}

/** What the space's work would cost: the path at each depth, a question to the tutor, a check of a reply. Each is null when it took too long. */
async function spaceEstimates(ctx: EstimateContext, store: Store, goal: Goal) {
  const question = await questionPart(ctx.config, store, goal, null, ctx.openrouter);
  const [depths, ask, check] = await Promise.all([
    // What the path would cost at each depth: planning it once from this material, then a session a concept.
    quickEstimate(async () => {
      const plan = await estimatePlan(ctx, planningChars(store, goal));
      return Promise.all(DEPTHS.map(async (d) => ({ depth: d, plan, sessions: await estimateSession(ctx, DEPTH_INFO[d].concepts) })));
    }),
    // One question to the tutor about the first document (RT1).
    quickEstimate(() => estimateCalls(ctx, [question.part])),
    // Explaining a reply back: one grading call, once more if its reply can't be used.
    quickEstimate(() => estimateCalls(ctx, [{ purpose: "grade", calls: [1, 2] }])),
  ]);
  return { depths, ask, check };
}

/** POST /space/material — add another link, file or pasted text to the space. No model is called. */
async function addMaterial({ deps, store, home, req, res }: SpaceContext, goal: Goal): Promise<void> {
  const body = NewSpaceSchema.parse(await readJsonBody(req, MAX_MATERIAL_BODY));
  if ("url" in body) await addFromLink(store, goal.id, body.url, learnerLinkFetch(req, deps.fetchPage));
  else {
    const title = body.title;
    const file = body.pdf ? pdfOf(body.pdf.data) : null;
    const sourceId = store.db.tx(() => {
      const source = addSource(store, goal.id, SourceInputSchema.parse({ kind: "text", title, concepts: [] }));
      saveSnapshot(store, source.id, { title, byline: null, site: null, published: null, blocks: body.pdf ? pdfBlocks(body.text) : pastedBlocks(body.text), leftOut: body.leftOut, scan: isScan(body) }, "paste", null);
      return source.id;
    });
    if (file) {
      await saveSpacePdf(store, home, goal.id, sourceId, { title, pages: pagesOf(body) }, file, new Date()).catch((err: unknown) => {
        deleteSource(store, sourceId);
        throw err;
      });
    }
  }
  sendJson(res, 201, { material: spaceMaterial(store, goal.id) });
}

/** POST /space/order — the space's materials in the order the learner put them. */
async function reorderMaterial({ store, req, res }: SpaceContext, goal: Goal): Promise<void> {
  const { sourceIds } = z.strictObject({ sourceIds: z.array(z.number().int()).max(1000) }).parse(await readJsonBody(req));
  orderMaterial(store, goal.id, sourceIds);
  sendJson(res, 200, { material: spaceMaterial(store, goal.id) });
}

/**
 * One question to the tutor, as estimated (RT1): the copies that start the prompt, read from the model's cache while
 * they are in it, else written to it (Claude asked directly) or sent as they are; and what the question adds (the
 * instructions, the recent turns, the notebook's open questions, a selection and passages picked by its words, and the
 * sections asked about when the copy is too long to send whole). (A reply that can't be used is asked for once more; it
 * is rare, about 3 in 100, so it isn't in the range.) Once a question was answered with the copies cached, they and what
 * a question adds are counted as those calls were billed: a model's own count can be half as much again as a guess from the text.
 */
async function questionPart(config: Config, store: Store, goal: Goal, open: number | null, openrouter?: OpenRouterPrices): Promise<{ part: Part; copy: TutorCopy; copyTokens: number; until: number | null }> {
  const ref = chainFor(config, "tutor")[0];
  const copy = tutorCopy(store, goal.id, open, await copyTokenLimit(config, TUTOR_RESERVE_TOKENS, openrouter));
  const until = ref && copy.reads === "whole" ? cachedUntil(ref, copy.prefix) : null;
  const writes = !!ref && copy.reads === "whole" && writesCache(ref, config);
  const guess = tokensOf(copy.prefix);
  const billed = ref && (until !== null || writes) ? billedQuestion(store, goal.id, ref, copy.prefix, guess) : null;
  const rest = billed?.rest ?? DEFAULT_PROFILES.tutor.input + Math.ceil(TUTOR_CHARS / 4) + copy.sectionsTokens;
  const input = copyInput(billed?.copy ?? guess, until !== null, writes);
  // Its instructions say it may draw (until the learner's history has them); what a drawing adds is counted apart (`withDrawing`). The reply has no quotes unless asked (RT7).
  const part: Part = { purpose: "tutor", calls: [1, 1], wholeInput: rest + input.sent, cache: { ...input.cache, measured: !!billed?.exact }, extraOutputUntilCalibrated: -CITATIONS_OUTPUT, extraUntilCalibrated: FIGURE_RULE_TOKENS };
  // A PDF's page on screen goes with the question (PD1), and its picture when it asks what the page shows.
  if (copy.open && hasPages(store, copy.open.id)) part.mayAddInput = PAGE_TOKENS;
  return { part, copy, copyTokens: billed?.copy ?? guess, until };
}

/**
 * What a question like this was billed: the start of the prompt (the instructions and the copies), and what else it
 * sent, on average. `exact`: this very start was billed so. After a restart that isn't known, and the goal's latest
 * question stands for it when it was about as long as `guess`: as an estimate, spread as one. Null without either.
 */
function billedQuestion(store: Store, goalId: string, ref: string, prefix: string, guess: number): { copy: number; rest: number; exact: boolean } | null {
  const parsed = parseModelRef(ref);
  if (!parsed) return null;
  const calls = store.db.all<{ input: number; cached: number }>(
    "SELECT input, cache_read + cache_write AS cached FROM model_calls WHERE goal_id = ? AND purpose = 'tutor' AND status = 'ok' AND provider = ? AND model = ? AND cache_read + cache_write > 0 ORDER BY ts DESC LIMIT 20",
    goalId,
    parsed.provider,
    parsed.model,
  );
  const exact = billedTokens(ref, prefix);
  const copy = exact ?? calls.find((c) => c.cached >= guess * 0.8 && c.cached <= guess * 2)?.cached;
  if (copy === undefined) return null;
  // Only calls that had these copies cached: another tutor's, or one that sent the copy as plain input, says nothing of this.
  const alike = calls.filter((c) => Math.abs(c.cached - copy) <= copy * 0.1);
  if (!alike.length) return null;
  return { copy, rest: Math.round(alike.reduce((sum, c) => sum + c.input, 0) / alike.length), exact: exact !== null };
}

/** The same question asking for a picture: it carries the figures help, its reply a figure (SK2, FE4), and the tutor looks at it (D166). */
const withDrawing = (question: Part): Part[] => [{ ...question, mayAddInput: (question.mayAddInput ?? 0) + FIGURE_HELP_TOKENS, mayAddOutput: DRAWING_OUTPUT_TOKENS }, figureLooks()];

/** **Sources** on an answer (RT7): one call reading what a question reads (at most), and writing the answer's quotes. */
function sourcesPart(question: Part): Part {
  return { purpose: "tutor_sources", calls: [1, 1], ...(question.mayAddInput ? { mayAddInput: PAGE_TEXT_TOKENS } : {}), ...(question.wholeInput !== undefined ? { wholeInput: question.wholeInput } : {}), ...(question.cache ? { cache: question.cache } : {}) };
}

/** How the copies' tokens are paid for: read from the cache, written to it, or sent as plain input. */
function copyInput(tokens: number, cached: boolean, writes: boolean): { sent: number; cache: { read: number; write: number } } {
  if (cached) return { sent: 0, cache: { read: tokens, write: 0 } };
  if (writes) return { sent: 0, cache: { read: 0, write: tokens } };
  return { sent: tokens, cache: { read: 0, write: 0 } };
}

/**
 * GET /space/ask?open=<sourceId> — a question about the document that is open (RT1): what it costs, whether the copy is
 * read whole or in parts, and, while the copy is in the model's cache, how much of it is read at the cached price.
 */
async function sendAskEstimate({ deps, store, home, req, res }: SpaceContext, goal: Goal): Promise<void> {
  const config = await loadConfig(home);
  const tutors = chainFor(config, "tutor");
  if (!tutors[0]) return sendJson(res, 200, { ask: null });
  const open = Number(new URL(req.url ?? "/", "http://gateway").searchParams.get("open")) || null;
  const { part, copy, copyTokens, until } = await questionPart(config, store, goal, open, deps.openrouterPrices);
  const ctx = { db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices };
  const [estimate, drawing, document, sources] = await Promise.all([
    quickEstimate(() => estimateCalls(ctx, [part])),
    quickEstimate(() => estimateCalls(ctx, withDrawing(part))),
    quickEstimate(() => estimateCalls(ctx, [{ purpose: "space_document", calls: [1, 1] }])),
    quickEstimate(() => estimateCalls(ctx, [sourcesPart(part)])),
  ]);
  const cached = until === null ? null : { tokens: copyTokens, until: new Date(until).toISOString() };
  sendJson(res, 200, { ask: { estimate, drawing, document, sources, model: tutors[0], local: allLocal(tutors), reads: copy.reads, choice: copy.choice, leftOut: copy.leftOut.length, cached } });
}

/** POST /space/reads { sourceId, whole } — whether the tutor is sent a long document whole with each question, or its parts (RT9). No model is called. */
async function chooseReads({ store, req, res }: SpaceContext, goal: Goal): Promise<void> {
  const { sourceId, whole } = z.strictObject({ sourceId: z.number().int(), whole: z.boolean() }).parse(await readJsonBody(req));
  chooseWhole(store, goal.id, sourceId, whole);
  sendJson(res, 200, { whole });
}

// /space/tutor — the conversation beside the document. A question's passages are found on this
// computer; the tutor model is the only thing called.

/** GET /space/tutor — the conversation so far. */
function sendTutorMessages({ store, res }: SpaceContext, goal: Goal): void {
  sendJson(res, 200, { messages: spaceMessages(store, goal.id), archived: archivedSpace(store, goal.id) });
}

const ShownSchema = z.object({ shown: z.number().int().nullable().optional() });

/** DELETE /space/tutor — start the conversation over (a turn that failed is forgotten too). */
async function clearTutorMessages({ store, req, res }: SpaceContext, goal: Goal): Promise<void> {
  const { shown } = ShownSchema.parse(await readJsonBody(req));
  clearSpaceMessages(store, goal.id, shown);
  tutorTurnsFor(store).forget(spaceConversation(goal.id));
  sendJson(res, 200, { messages: [] });
}

/** /space/tutor/archive and …/archive/:at (AR3). False when the method isn't one the route takes. No model is called. */
async function archiveRoute(ctx: SpaceContext, method: string, goalId: string, at: string | undefined): Promise<boolean> {
  const { store, req, res } = ctx;
  const goal = spaceGoal(store, goalId);
  if (method === "GET" && at) {
    sendJson(res, 200, { messages: archivedSpaceMessages(store, goal.id, at) });
    return true;
  }
  if (method === "POST") {
    const { shown } = ShownSchema.parse(await readJsonBody(req));
    // A question being answered, or waiting its turn, belongs to the conversation it was asked in.
    if (tutorTurnsFor(store).busy(spaceConversation(goal.id))) throw new StateError("conflict", WAIT_FOR_TURN);
    at ? unarchiveSpace(store, goal.id, at, shown) : archiveSpace(store, goal.id, shown);
    // A turn that failed was the other conversation's.
    tutorTurnsFor(store).forget(spaceConversation(goal.id));
  } else if (method === "DELETE" && at) deleteArchivedSpace(store, goal.id, at);
  else return false;
  sendTutorMessages(ctx, goal);
  return true;
}

type TutorTurn = Parameters<typeof askTutor>[3];

/** POST /space/tutor — a question, or a selected passage, for the tutor: answered whole, or sentence by sentence. */
async function askTheTutor(ctx: SpaceContext, goal: Goal): Promise<void> {
  const { deps, store, home, req, res } = ctx;
  const input = TutorSchema.parse(await readJsonBody(req, PICTURE_MAX + 64 * 1024));
  const config = await configWithModel(home);
  const turnInput = { question: input.question ?? null, selection: input.selection ?? null, explain: input.explain ?? false, reading: input.reading ?? null, mayChange: input.mayChange ?? null };
  if (input.stream) {
    await streamTutorTurn(ctx, goal, config, turnInput, input.key ?? null);
    return;
  }
  const turn = await withUsage({ goalId: goal.id }, () => askTutor({ streamer: deps.streamer, config, openrouter: deps.openrouterPrices }, store, goal, turnInput));
  sendJson(res, 200, { messages: [turn.asked, turn.reply] });
}

/**
 * The tutor's reply as server-sent events. Each sentence goes out as soon as it is written and its
 * quote has been checked. The turn is the gateway's (JB1): leaving the page doesn't stop it, and it is kept when it
 * finishes; only Stop (`POST …/tutor/stop`) does, and then nothing of it is kept. It starts after one under way.
 */
async function streamTutorTurn({ deps, store, res }: SpaceContext, goal: Goal, config: Config, turnInput: TutorTurn, key: string | null): Promise<void> {
  const turns = tutorTurnsFor(store);
  const selection = turnInput.selection;
  const info = { goalId: goal.id, kind: "reply" as const, asked: askedQuestion(turnInput), quote: selection?.text ?? null, sourceId: selection?.sourceId ?? null, messageId: null, key };
  const running = turns.start(spaceConversation(goal.id), info, async (run) => {
    // `figure`: the reply's figure is being drawn, or checked (D166): the page shows a card in its place.
    const llm = { streamer: deps.streamer, config, signal: run.signal, openrouter: deps.openrouterPrices, onFigure: (stage: string) => run.emit("figure", { stage }), onDocument: (stage: "writing" | "saved") => run.emit("document", { stage }) };
    const turn = await withUsage({ goalId: goal.id }, () => askTutor(llm, store, goal, turnInput, (sentence) => run.emit("sentence", { sentence }), () => run.changing()));
    run.emit("done", { messages: [turn.asked, turn.reply] });
  }, tutorErrorMessage);
  await sendTurnEvents(res, turns, running);
}

function tutorErrorMessage(err: unknown): string {
  if (err instanceof ModelCallError) return friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model");
  return (err as Error).message || "The tutor couldn't answer.";
}

/** **Recommend again** with the prompt chosen (PX4): fresh (none), the same as last time, or edited. */
const RecommendSchema = z.strictObject({ prompt: PromptChoiceSchema.optional() });

/**
 * POST /space/goals { prompt? } — ask for goals to be recommended for this document (one model call), with the prompt
 * chosen (PX4), then answer as the Goals tab.
 */
async function recommendSpaceGoals(ctx: SpaceContext, goal: Goal): Promise<void> {
  const { deps, store, home, req } = ctx;
  const config = await loadConfig(home);
  const body = RecommendSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  if (sectionPlaces(store, goal.id).length === 0) throw new HttpError(409, "conflict", "This space has no document to recommend goals from.");
  const prompt = await resolvePromptChoice({ ...deps, store, home }, store, { kind: "space_goals", goal }, body.prompt, null);
  // How they were recommended is recorded (PX2), and kept once they are saved.
  const built = await withBuildRecord(() => withUsage({ goalId: goal.id }, () => recommendGoals({ streamer: deps.streamer, config }, store, goal, prompt))).catch((err: unknown) => {
    throw unreadableAfterEdit(err, prompt);
  });
  keepRecord(store.db, { kind: "space_goals", goalId: goal.id, subject: goal.id, model: built.value.model, steps: built.steps, how: prompt?.how ?? "fresh", fromRecordId: prompt?.fromRecordId ?? null });
  await sendSpaceGoals(ctx, goal, 201, config);
}

/** After an edit to the prompt, an answer that couldn't be read says the edit may be why (PX4); the goals there were stay. */
function unreadableAfterEdit(err: unknown, prompt: ChosenPrompt | null): unknown {
  if (prompt?.how === "edited" && err instanceof UnreadableReplyError) return new HttpError(502, "unreadable_after_edit", UNREADABLE_AFTER_EDIT.space_goals);
  return err;
}

/**
 * /space/goals — the Goals tab (RN3b): the goals last recommended for this document, what "Recommend goals"
 * would cost, and the goals started from the space with their progress.
 */
async function sendSpaceGoals({ deps, store, home, res }: SpaceContext, goal: Goal, status: 200 | 201, loaded?: Config): Promise<void> {
  const config = loaded ?? (await loadConfig(home));
  const tutors = chainFor(config, "tutor");
  const ctx = { db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices };
  // The document's map goes with the request: its size is what the call mostly costs.
  const mapChars = Math.min(MAP_CHARS, spaceMaterial(store, goal.id).reduce((n, m) => n + m.sections.length * 450, 0));
  const estimate = tutors[0] ? await quickEstimate(() => estimateCalls(ctx, [{ purpose: "goals", calls: [1, 2], extraInput: Math.ceil(mapChars / 4) }])) : null;
  sendJson(res, status, {
    recommended: recommendation(store, goal.id),
    suggested: suggestedInConversation(store, goal.id).slice(0, 12),
    started: startedFrom(store, goal.id),
    // Where each section is in the document, for a goal's sections to be shown.
    sections: sectionPlaces(store, goal.id),
    depth: goal.depth ?? null,
    ask: tutors[0] ? { estimate, model: tutors[0], local: allLocal(tutors) } : null,
  });
}

/** What the space's tutor suggested in conversation, newest first, without repeats. */
function suggestedInConversation(store: Store, goalId: string): { title: string; why: string }[] {
  const suggested: { title: string; why: string }[] = [];
  for (const g of goalsSuggestedIn(store, goalId)) {
    const repeated = suggested.some((x) => x.title.toLowerCase() === g.title.toLowerCase());
    if (!repeated) suggested.push(g);
  }
  return suggested;
}

/** POST /space/depth — change how well the learner wants to understand it. */
async function changeDepth({ store, home, req, res }: SpaceContext, goal: Goal): Promise<void> {
  const { depth } = z.strictObject({ depth: z.enum(DEPTHS) }).parse(await readJsonBody(req));
  const updated = chooseDepth(store, goal, depth);
  store.addJournal(goal.id, "goal", `Depth chosen: ${DEPTH_INFO[depth].label} (able to ${DEPTH_INFO[depth].can}).`);
  await writeGoalWorkspace(store, home, goal.id);
  sendJson(res, 200, { depth: updated.depth, targetLevel: updated.targetLevel });
}
