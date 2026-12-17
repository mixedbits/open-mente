import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { planningPdf } from "../goal/pdf.ts";
import type { ChosenPrompt } from "../models/chosen-prompt.ts";
import { freshPlanPrompt } from "../planner/run-build.ts";
import { feedbackLine } from "../planner/prompt.ts";
import { focusLine } from "../session/lesson-prompt.ts";
import type { SessionPreparer } from "../session/prepare.ts";
import { latestRecordOf, mainPromptOf, recordById, recordOwner, textPieces } from "../state/build-records.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { estimatePlanPrompt, estimateSessionWithLesson, type Estimate } from "../usage/estimate.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

/**
 * Building a lesson or a roadmap again with the prompt chosen (PX3, D137): **Build it fresh** (as before), **Same as
 * last time** (the main step's prompt of the version there is, sent again) or **Edit…** (that prompt, or a fresh one,
 * changed). Only the main step's prompt is chosen; everything that checks what comes back runs as before.
 */

export interface PromptsDeps {
  store?: Store;
  preparer?: SessionPreparer;
  home?: string;
  openrouterPrices?: OpenRouterPrices;
}

/** What is built again: a lesson on a concept of a goal, or a goal's roadmap. */
export type PromptTarget = { kind: "lesson"; goal: Goal; conceptId: string } | { kind: "plan"; goal: Goal };

/** A piece of a prompt as the editor shows it: text, which can be changed, or material, by its hash, which can only be kept or removed. */
export type PromptPiece = { text: string } | { material: string; label: string; words: number };

/** The most text an edited prompt may have, besides its material (which is the app's, by its hash). */
export const EDITED_TEXT_MAX = 200_000;
/** The most an edited prompt may be once put back together, its material in it. */
export const ASSEMBLED_MAX = 400_000;
/** The most a request carrying an edited prompt may be. */
export const PROMPT_BODY_MAX = 1024 * 1024;

const HASH = /^[0-9a-f]{64}$/;
const PieceSchema = z.union([z.strictObject({ text: z.string().max(EDITED_TEXT_MAX) }), z.strictObject({ material: z.string().regex(HASH) })]);
const PiecesSchema = z.array(PieceSchema).max(500);

/** The prompt a build again is asked for with. Fresh is today's build; a focus or changes typed beside it go with the request. */
export const PromptChoiceSchema = z.discriminatedUnion("how", [
  z.strictObject({ how: z.literal("fresh") }),
  z.strictObject({ how: z.literal("same"), fromRecordId: z.number().int().positive() }),
  z.strictObject({ how: z.literal("edited"), fromRecordId: z.number().int().positive().nullable(), system: PiecesSchema, user: PiecesSchema }),
]);
export type PromptChoice = z.infer<typeof PromptChoiceSchema>;
type EditedPieces = Extract<PromptChoice, { how: "edited" }>;

interface PromptText {
  system: string;
  user: string;
  /** A PDF was sent with it (a roadmap's). */
  pdf?: boolean;
}

function subjectOf(target: PromptTarget): string {
  if (target.kind === "lesson") return target.conceptId;
  return target.goal.id;
}

function learnerOf(store: Store, goal: Goal): string {
  return store.learnerOf(goal.id).id;
}

function whatItIs(target: PromptTarget): string {
  if (target.kind === "lesson") return "lesson";
  return "roadmap";
}

/** The version a prompt is taken from: one of this learner's, of this very lesson's concept or goal's roadmap. */
function recordOfTarget(store: Store, target: PromptTarget, id: number): { prompt: PromptText; version: number } {
  const owner = recordOwner(store.db, id);
  const ours = owner && owner.kind === target.kind && owner.subject === subjectOf(target) && owner.learnerId === learnerOf(store, target.goal);
  if (!ours) throw new HttpError(404, "not_found", `That version isn't one of this ${whatItIs(target)}'s.`);
  const prompt = mainPromptOf(recordById(store.db, id)!);
  if (!prompt) throw new HttpError(409, "no_prompt", "Nothing was kept of that version's prompt.");
  return { prompt, version: owner.version };
}

/** The main step's prompt of the version there is, if one was kept. */
function lastPrompt(store: Store, target: PromptTarget): { prompt: PromptText; recordId: number; version: number } | null {
  const record = latestRecordOf(store.db, target.kind, subjectOf(target), learnerOf(store, target.goal));
  if (!record) return null;
  const prompt = mainPromptOf(record);
  if (!prompt) return null;
  return { prompt, recordId: record.id, version: record.version };
}

/** Why **Same as last time** can't be chosen for a roadmap whose PDF was sent with its prompt, and can't be now. */
const PDF_NOT_SENDABLE =
  "The draft you have was planned from the goal's PDF itself, which can't be sent now (its file is gone, or the planning model doesn't read PDFs): build it fresh, or edit a fresh prompt.";

/** Can the goal's PDF be sent with the planner's prompt now, as it was with the version's? */
async function pdfSendable(deps: PromptsDeps, store: Store, goal: Goal): Promise<boolean> {
  const home = deps.home ?? openmenteHome();
  const config = await loadConfig(home);
  return (await planningPdf(store, home, { config, openrouter: deps.openrouterPrices }, goal)) !== null;
}

/** Why a version's prompt can't be sent again as it was, or null when it can: one sent with a PDF needs the PDF. */
async function whyNotAgain(deps: PromptsDeps, store: Store, target: PromptTarget, prompt: PromptText): Promise<string | null> {
  if (!prompt.pdf) return null;
  if (await pdfSendable(deps, store, target.goal)) return null;
  return PDF_NOT_SENDABLE;
}

/** Why **Same as last time** can't be chosen: nothing was kept of how the one there is was made. */
function noLastReason(target: PromptTarget): string {
  if (target.kind === "lesson") return "This lesson was made before prompts were kept: build it fresh, and the next time this is there.";
  return "This draft was made before prompts were kept: build it fresh, and the next time this is there.";
}

/** The prompt a fresh build would send now, made without calling a model. */
function freshPrompt(deps: PromptsDeps, store: Store, target: PromptTarget): PromptText {
  if (target.kind === "plan") return freshPlanPrompt(store, target.goal, null);
  if (!deps.preparer) throw new HttpError(503, "state_unavailable", "Lessons aren't available.");
  const prompt = deps.preparer.freshLessonPrompt(target.goal.id, target.conceptId, null);
  if (!prompt) throw new HttpError(409, "not_studyable", "A lesson can't be made about this concept now.");
  return prompt;
}

/** The queue's items building this lesson or roadmap again with a chosen prompt (one that failed, to be edited again). */
function itemPrompts(store: Store, target: PromptTarget): { id: string; prompt: ChosenPrompt }[] {
  const out: { id: string; prompt: ChosenPrompt }[] = [];
  for (const item of store.lessonQueue()) {
    if (item.goalId !== target.goal.id || item.kind !== target.kind) continue;
    if (target.kind === "lesson" && item.conceptId !== target.conceptId) continue;
    const prompt = store.queueItemPrompt(item.id);
    if (prompt) out.push({ id: item.id, prompt });
  }
  return out;
}

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** "source · Title" from a block's first line: "<<<source Title" or "--- Title (kind) ---". */
function materialLabel(block: string): string {
  const first = block.split("\n", 1)[0]!;
  const angled = /^<<<(\w+)(.*)$/.exec(first);
  if (angled) return `${angled[1]}${angled[2]}`.trim();
  const dashed = /^--- (.+) ---$/.exec(first);
  if (dashed) return dashed[1]!;
  return first.slice(0, 80);
}

/** The words of a block of material, inside its fences. */
function materialWords(block: string): number {
  const inside = block.split("\n").slice(1, -1).join(" ");
  return inside.split(/\s+/).filter(Boolean).length;
}

/** A prompt's text as the editor's pieces: its material apart, by its hash. */
export function piecesOf(text: string): PromptPiece[] {
  return textPieces(text).map((p) => {
    if (!p.material) return { text: p.text };
    return { material: hashOf(p.text), label: materialLabel(p.text), words: materialWords(p.text) };
  });
}

/** A block of material an edit may keep, and how many times at most: as often as one prompt it can start from has it. */
interface AllowedMaterial {
  text: string;
  times: number;
}

/** The material an edit may keep: what the prompts it can start from were sent, by its hash. */
function materialOf(prompts: readonly PromptText[]): Map<string, AllowedMaterial> {
  const found = new Map<string, AllowedMaterial>();
  for (const prompt of prompts) {
    const inThis = new Map<string, AllowedMaterial>();
    for (const text of [prompt.system, prompt.user]) {
      for (const piece of textPieces(text)) {
        if (!piece.material) continue;
        const hash = hashOf(piece.text);
        const seen = inThis.get(hash);
        inThis.set(hash, { text: piece.text, times: (seen?.times ?? 0) + 1 });
      }
    }
    for (const [hash, allowed] of inThis) {
      const before = found.get(hash);
      if (!before || before.times < allowed.times) found.set(hash, allowed);
    }
  }
  return found;
}

/**
 * Pieces put back together: text as it is, material as it was sent, fences and all. `used` counts each block across
 * the prompt's parts: no more times than a prompt it started from had it.
 */
function assemble(pieces: EditedPieces["system"], material: Map<string, AllowedMaterial>, used: Map<string, number>): string {
  let text = "";
  for (const piece of pieces) {
    if ("text" in piece) {
      text += piece.text;
      continue;
    }
    const allowed = material.get(piece.material);
    if (!allowed) throw new HttpError(400, "unknown_material", "The prompt has material that wasn't in the prompt it started from.");
    const times = (used.get(piece.material) ?? 0) + 1;
    if (times > allowed.times) throw new HttpError(400, "repeated_material", "The prompt has the same material more times than the prompt it started from.");
    used.set(piece.material, times);
    text += allowed.text;
  }
  return text;
}

function textLength(pieces: EditedPieces["system"]): number {
  let length = 0;
  for (const piece of pieces) {
    if ("text" in piece) length += piece.text.length;
  }
  return length;
}

/**
 * An edited prompt as it is sent: its material only what the prompt it could start from was sent (the version named,
 * a fresh one, or an edit of it in the queue), never typed in; its own text within bounds.
 */
function editedPrompt(deps: PromptsDeps, store: Store, target: PromptTarget, edit: EditedPieces): ChosenPrompt {
  if (textLength(edit.system) + textLength(edit.user) > EDITED_TEXT_MAX) throw new HttpError(413, "too_long", "The edited prompt is too long.");
  const starts: PromptText[] = [freshPrompt(deps, store, target), ...itemPrompts(store, target).map((i) => i.prompt)];
  if (edit.fromRecordId !== null) starts.push(recordOfTarget(store, target, edit.fromRecordId).prompt);
  const material = materialOf(starts);
  const used = new Map<string, number>();
  const system = assemble(edit.system, material, used);
  const user = assemble(edit.user, material, used);
  if (system.length + user.length > ASSEMBLED_MAX) throw new HttpError(413, "too_long", "The edited prompt is too long, with its material in it.");
  return { how: "edited", fromRecordId: edit.fromRecordId, system, user };
}

/** The line a fresh build adds for a focus (a lesson) or changes asked for (a roadmap); null when none was typed. */
function askedLine(target: PromptTarget, asked: string | null): string | null {
  if (target.kind === "lesson") return focusLine(asked);
  return feedbackLine(asked);
}

/**
 * The version's prompt as it was sent, with the focus or changes typed now added as a fresh build adds them. One that
 * was sent with the goal's PDF is refused when the PDF can't be sent now.
 */
async function samePrompt(deps: PromptsDeps, store: Store, target: PromptTarget, fromRecordId: number, asked: string | null): Promise<ChosenPrompt> {
  const { prompt } = recordOfTarget(store, target, fromRecordId);
  const why = await whyNotAgain(deps, store, target, prompt);
  if (why) throw new HttpError(409, "pdf_not_sendable", why);
  const line = askedLine(target, asked);
  let user = prompt.user;
  if (line && target.kind === "lesson") user = `${user}\n${line}`;
  if (line && target.kind === "plan") user = `${user}\n\n${line}`;
  return { how: "same", fromRecordId, system: prompt.system, user };
}

/**
 * The prompt a build again is to send, as the queue keeps it with the item; null for a fresh build. `asked`: the focus
 * (a lesson) or the changes (a roadmap) typed beside the choice, which go with **Same as last time** as with fresh.
 */
export async function resolvePromptChoice(deps: PromptsDeps, store: Store, target: PromptTarget, choice: PromptChoice | undefined, asked: string | null): Promise<ChosenPrompt | null> {
  if (!choice || choice.how === "fresh") return null;
  if (choice.how === "same") return samePrompt(deps, store, target, choice.fromRecordId, asked);
  return editedPrompt(deps, store, target, choice);
}

/** About four characters a token, as the app's estimates count text. */
function tokensOf(prompt: PromptText): number {
  return Math.ceil((prompt.system.length + prompt.user.length) / 4);
}

async function estimateFor(deps: PromptsDeps, store: Store, target: PromptTarget, tokens: number): Promise<Estimate | null> {
  const config = await loadConfig(deps.home ?? openmenteHome());
  if (!config.models.primary) return null;
  const ctx = { db: store.db, config, openrouter: deps.openrouterPrices };
  if (target.kind === "plan") return quickEstimate(() => estimatePlanPrompt(ctx, tokens));
  return quickEstimate(() => estimateSessionWithLesson(ctx, tokens));
}

/** What the editor opens with. */
interface PromptToEdit {
  available: true;
  start: "last" | "fresh" | "item";
  /** The version it is taken from, if any. */
  recordId: number | null;
  version: number | null;
  system: PromptPiece[];
  user: PromptPiece[];
  tokens: number;
}

function toEdit(start: PromptToEdit["start"], prompt: PromptText, recordId: number | null, version: number | null): PromptToEdit {
  return { available: true, start, recordId, version, system: piecesOf(prompt.system), user: piecesOf(prompt.user), tokens: tokensOf(prompt) };
}

/** The version an item's edit was taken from, if it is still kept. */
function versionOf(store: Store, recordId: number | null): number | null {
  if (recordId === null) return null;
  return recordOwner(store.db, recordId)?.version ?? null;
}

async function promptToEdit(deps: PromptsDeps, store: Store, target: PromptTarget, start: string, itemId: string | null): Promise<PromptToEdit | { available: false; reason: string }> {
  if (start === "fresh") return toEdit("fresh", freshPrompt(deps, store, target), null, null);
  if (start === "item") {
    const item = itemPrompts(store, target).find((i) => i.id === itemId);
    if (!item) throw new HttpError(404, "not_found", "That build isn't in the queue any more.");
    return toEdit("item", item.prompt, item.prompt.fromRecordId, versionOf(store, item.prompt.fromRecordId));
  }
  const last = lastPrompt(store, target);
  if (!last) return { available: false, reason: noLastReason(target) };
  const why = await whyNotAgain(deps, store, target, last.prompt);
  if (why) return { available: false, reason: why };
  return toEdit("last", last.prompt, last.recordId, last.version);
}

const TargetQuery = z.object({ goal: z.string().min(1).max(100), concept: z.string().min(1).max(64).optional() });
const EstimateSchema = z.strictObject({
  kind: z.enum(["lesson", "plan"]),
  goal: z.string().min(1).max(100),
  conceptId: z.string().min(1).max(64).nullish(),
  fromRecordId: z.number().int().positive().nullable(),
  system: PiecesSchema,
  user: PiecesSchema,
});

function targetFor(store: Store, kind: "lesson" | "plan", goalRef: string, conceptId: string | null | undefined): PromptTarget {
  const goal = store.getGoal(goalRef);
  if (kind === "plan") return { kind, goal };
  if (!conceptId || !store.concepts(goal.id).some((c) => c.id === conceptId)) throw new HttpError(404, "not_found", "That concept isn't in this goal.");
  return { kind, goal, conceptId };
}

/**
 * GET  /api/prompts/lesson?goal=&concept=&start=last|fresh|item&item= — the lesson writer's prompt to edit, as pieces
 * GET  /api/prompts/plan?goal=&start=last|fresh|item&item=              — the planner's
 *      `last`: the version there is (`available: false` with a reason when none was kept); `fresh`: what a fresh
 *      build would send now; `item`: the edit a queue item was built with (**Edit again**). With the name of the
 *      learner whose profile it is made from.
 * POST /api/prompts/estimate { kind, goal, conceptId?, fromRecordId, system, user } — what building with these pieces
 *      costs, its input counted from their length.
 * No model is called.
 */
export async function handlePrompts(deps: PromptsDeps, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith("/api/prompts/")) return false;
  const store = deps.store;
  if (!store) throw new HttpError(503, "state_unavailable", "Prompts aren't available.");
  try {
    const read = /^\/api\/prompts\/(lesson|plan)$/.exec(url.pathname);
    if (read && req.method === "GET") {
      const q = TargetQuery.parse(Object.fromEntries(url.searchParams));
      const target = targetFor(store, read[1] as "lesson" | "plan", q.goal, q.concept);
      const start = url.searchParams.get("start") ?? "last";
      // Whose profile a fresh prompt is made from, for the page to say so.
      const learnerName = store.learnerOf(target.goal.id).name;
      sendJson(res, 200, { ...(await promptToEdit(deps, store, target, start, url.searchParams.get("item"))), learnerName });
      return true;
    }
    if (url.pathname === "/api/prompts/estimate" && req.method === "POST") {
      const body = EstimateSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
      const target = targetFor(store, body.kind, body.goal, body.conceptId);
      const prompt = editedPrompt(deps, store, target, { how: "edited", fromRecordId: body.fromRecordId, system: body.system, user: body.user });
      const tokens = tokensOf(prompt);
      sendJson(res, 200, { tokens, estimate: await estimateFor(deps, store, target, tokens) });
      return true;
    }
    return false;
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : 409, err.code, err.message);
    throw err;
  }
}
