import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { planningPdf } from "../goal/pdf.ts";
import { suggestPrompt } from "../library/library.ts";
import type { ChosenPrompt, PromptPair } from "../models/chosen-prompt.ts";
import type { PromptOverrides } from "../prompts/overrides.ts";
import { freshPracticePrompt } from "../packs/practice-prompt.ts";
import { packFor } from "../packs/registry.ts";
import { extensionFeedback, extensionPrompt } from "../planner/extend.ts";
import { extensionInputs } from "../planner/extend-inputs.ts";
import { freshPlanPrompt, leftOutOf } from "../planner/run-build.ts";
import { feedbackLine } from "../planner/prompt.ts";
import { focusLine } from "../session/lesson-prompt.ts";
import type { SessionPreparer } from "../session/prepare.ts";
import { offeredSections } from "../space/space.ts";
import { recommendPrompt } from "../space/recommend.ts";
import { freshSyllabusPrompt } from "../standing/fields.ts";
import { latestRecordIn, mainPromptOf, mainPromptsByConcept, recordIn, recordOwner, textPieces, type BuildRecord, type RecordScope } from "../state/build-records.ts";
import { subjectFit } from "../session/subject-fit.ts";
import { StateError, type Goal, type Store, type TargetLevel } from "../state/store.ts";
import { estimatePlanPrompt, estimatePromptCalls, estimateSessionWithLesson, type Estimate } from "../usage/estimate.ts";
import { quickEstimate } from "../usage/features.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import type { Verifier } from "../verify/verifier.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { conceptsForWorksheet, freshWorksheetPrompts, MakeSchema } from "./worksheet-make.ts";
import { worksheetRequest, WRITE_AT_ONCE } from "./worksheet-shared.ts";

/**
 * Building something again with the prompt chosen (PX3, PX4, D137): **Build it fresh** (as before), **Same as last
 * time** (the main step's prompt of the version there is, sent again) or **Edit…** (that prompt, or a fresh one,
 * changed). Only the main step's prompt is chosen; everything that checks what comes back runs as before. A check's
 * prompt is never edited: a checkpoint or a starting-point check is made fresh or the same as last time.
 */

export interface PromptsDeps {
  store?: Store;
  preparer?: SessionPreparer;
  home?: string;
  openrouterPrices?: OpenRouterPrices;
  /** The checker: a worksheet's concepts whose practice needs it can't be on one without it. */
  verifier?: Verifier;
}

/** The deps with the instructions changed in Settings read (PX5): fresh prompts are made with them. */
interface ReadyDeps extends PromptsDeps {
  overrides: PromptOverrides;
}

/** The deps, with the instructions changed in Settings read once for the request. */
async function ready(deps: PromptsDeps): Promise<ReadyDeps> {
  const config = await loadConfig(deps.home ?? openmenteHome());
  return { ...deps, overrides: config.prompts };
}

/**
 * What is built again: a lesson on a concept of a goal, a goal's roadmap, a raised target's additions, a concept's
 * practice problems, a worksheet made again, a check made again before it is started, a space's recommended goals, a
 * goal's suggested resources, or a subject's syllabus (every learner's: it belongs to no goal).
 */
export type PromptTarget =
  | { kind: "lesson"; goal: Goal; conceptId: string }
  | { kind: "plan"; goal: Goal }
  | { kind: "extension"; goal: Goal; targetLevel: TargetLevel; targetNote: string | null }
  | { kind: "practice"; goal: Goal; conceptId: string; difficulty?: number }
  | { kind: "worksheet"; goal: Goal; worksheetId: string }
  | { kind: "checkpoint"; goal: Goal; assessmentId: string }
  | { kind: "space_goals"; goal: Goal }
  | { kind: "suggestions"; goal: Goal }
  | { kind: "syllabus"; subfieldId: string };

type Kind = PromptTarget["kind"];
const KINDS = ["lesson", "plan", "extension", "practice", "worksheet", "checkpoint", "space_goals", "suggestions", "syllabus"] as const satisfies readonly Kind[];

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

/** Made with one main step for each of its concepts (PX4): a worksheet, a check. */
function byConcept(kind: Kind): boolean {
  return kind === "worksheet" || kind === "checkpoint";
}

/** What a version that isn't one of the target's is said not to be one of. */
const OWNED_BY: Record<Kind, string> = {
  lesson: "this lesson's",
  plan: "this roadmap's",
  extension: "these additions'",
  practice: "this concept's problems",
  worksheet: "this worksheet's",
  checkpoint: "this check's",
  space_goals: "this space's goals",
  suggestions: "this goal's resources",
  syllabus: "this subject's syllabus",
};

/** Why **Same as last time** can't be chosen: nothing was kept of how the one there is was made. */
const NO_LAST: Record<Kind, string> = {
  lesson: "This lesson was made before prompts were kept: build it fresh, and the next time this is there.",
  plan: "This draft was made before prompts were kept: build it fresh, and the next time this is there.",
  extension: "These additions were proposed before prompts were kept: build them fresh, and the next time this is there.",
  practice: "No problems here were made with a prompt kept: make them fresh, and the next time this is there.",
  worksheet: "This worksheet was made before prompts were kept: make it fresh.",
  checkpoint: "This check was made before prompts were kept: make it fresh.",
  space_goals: "These goals were recommended before prompts were kept: recommend them fresh, and the next time this is there.",
  suggestions: "No resources were suggested here with a prompt kept: suggest them fresh, and the next time this is there.",
  syllabus: "No levels of this subject were written with a prompt kept: set it up fresh.",
};

/** Why a check's prompt can't be edited. */
const CHECKS_NOT_EDITED = "A check is made from the app's prompt: it can be made fresh or the same as last time, not edited.";
/** Why a pack that finds its material first (art) can only be built fresh. */
const GATHERED_FRESH = "Problems on artworks are written from the works found each time: make them fresh.";

function learnerOf(store: Store, goal: Goal): string {
  return store.learnerOf(goal.id).id;
}

/** The records a target's prompt may be taken from: the learner's, about this very thing (a syllabus: every learner's). */
function scopeOf(store: Store, target: PromptTarget): RecordScope {
  if (target.kind === "syllabus") return { kind: "syllabus", column: "subject", value: target.subfieldId, learnerId: null };
  const learnerId = learnerOf(store, target.goal);
  if (target.kind === "lesson") return { kind: "lesson", column: "subject", value: target.conceptId, learnerId };
  if (target.kind === "practice") return { kind: "practice", column: "concept_id", value: target.conceptId, learnerId };
  if (target.kind === "worksheet") return { kind: "worksheet", column: "worksheet_id", value: target.worksheetId, learnerId };
  if (target.kind === "checkpoint") return { kind: "checkpoint", column: "assessment_id", value: target.assessmentId, learnerId };
  if (target.kind === "suggestions") return { kind: "suggestions", column: "goal_id", value: target.goal.id, learnerId };
  // A roadmap's, its additions' and a space's goals' versions are counted on the goal.
  return { kind: target.kind, column: "subject", value: target.goal.id, learnerId };
}

/** The goal a target is about; null for a syllabus, which is every learner's. */
function goalOf(target: PromptTarget): Goal | null {
  if (target.kind === "syllabus") return null;
  return target.goal;
}

/** A target's version by its id: one of this learner's, of this very thing. */
function recordOfTarget(store: Store, target: PromptTarget, id: number): BuildRecord {
  const record = recordIn(store.db, scopeOf(store, target), id);
  if (!record) throw new HttpError(404, "not_found", `That version isn't one of ${OWNED_BY[target.kind]}.`);
  return record;
}

/** Does a concept's practice find its material first (art)? Its prompt is then never chosen. */
function gathers(store: Store, conceptId: string): boolean {
  const concept = store.db.get<{ pack: string; kind: string }>("SELECT pack, kind FROM concepts WHERE id = ?", conceptId);
  if (!concept) return false;
  return !!packFor(concept)?.gather;
}

/** A worksheet's or a check's main prompts, by concept: those whose prompt can be chosen (not art's). */
function conceptPromptsOf(store: Store, record: BuildRecord): Record<string, PromptPair> {
  const out: Record<string, PromptPair> = {};
  for (const [conceptId, prompt] of mainPromptsByConcept(record)) {
    if (!gathers(store, conceptId)) out[conceptId] = prompt;
  }
  return out;
}

/** A version's one main prompt, to be sent again or edited; a worksheet's only when it is about one concept. Null when it has none. */
function singlePromptOf(store: Store, target: PromptTarget, record: BuildRecord): PromptText | null {
  if (!byConcept(target.kind)) return mainPromptOf(record);
  const prompts = Object.values(conceptPromptsOf(store, record));
  if (prompts.length !== 1) return null;
  return prompts[0]!;
}

/** The main step's prompt of the version there is, if one was kept. */
function lastPrompt(store: Store, target: PromptTarget): { record: BuildRecord; prompt: PromptText | null } | null {
  const record = latestRecordIn(store.db, scopeOf(store, target));
  if (!record) return null;
  if (byConcept(target.kind) && Object.keys(conceptPromptsOf(store, record)).length === 0) return null;
  const prompt = singlePromptOf(store, target, record);
  if (!prompt && !byConcept(target.kind)) return null;
  return { record, prompt };
}

/** Why **Same as last time** can't be chosen for a roadmap whose PDF was sent with its prompt, and can't be now. */
const PDF_NOT_SENDABLE =
  "The draft you have was planned from the goal's PDF itself, which can't be sent now (its file is gone, or the planning model doesn't read PDFs): build it fresh, or edit a fresh prompt.";

/** Can the goal's PDF be sent with the planner's prompt now, as it was with the version's? */
async function pdfSendable(deps: ReadyDeps, store: Store, goal: Goal): Promise<boolean> {
  const home = deps.home ?? openmenteHome();
  const config = await loadConfig(home);
  return (await planningPdf(store, home, { config, openrouter: deps.openrouterPrices }, goal)) !== null;
}

/**
 * Why a version's prompt can't be sent again as it was, or null when it can: one sent with a PDF needs the PDF; a
 * syllabus's must ask for the levels there are to write now; a concept's problems on artworks are found each time.
 */
async function whyNotAgain(deps: ReadyDeps, store: Store, target: PromptTarget, prompt: PromptText | null): Promise<NotAgain | null> {
  if (target.kind === "practice" && gathers(store, target.conceptId)) return { code: "gathered", reason: GATHERED_FRESH };
  if (target.kind === "syllabus") return syllabusWhyNot(store, target.subfieldId, prompt, deps.overrides);
  if (!prompt?.pdf || target.kind !== "plan") return null;
  if (await pdfSendable(deps, store, target.goal)) return null;
  return { code: "pdf_not_sendable", reason: PDF_NOT_SENDABLE };
}

/** Why a version's prompt can't be sent again, with the code a refusal of it has. */
interface NotAgain {
  code: string;
  reason: string;
}

/** Why a syllabus's version can't be sent again: none of its levels is left to write, or it wrote other levels than those now. */
function syllabusWhyNot(store: Store, subfieldId: string, prompt: PromptText | null, overrides: PromptOverrides): NotAgain | null {
  const fresh = freshSyllabusPrompt(store, subfieldId, overrides);
  if (!fresh) return { code: "nothing_to_write", reason: NOTHING_TO_WRITE };
  if (prompt && prompt.user !== fresh.prompt.user) {
    return { code: "other_levels", reason: "The last prompt kept for this subject wrote other levels than the ones to write now: set it up fresh, or edit a fresh prompt." };
  }
  return null;
}

const NOTHING_TO_WRITE = "Its levels are all written: setting it up only matches your concepts to them, with no prompt to choose.";

/** The prompt a fresh build would send now, made without calling a model. Throws why there is none to edit. */
function freshPrompt(deps: ReadyDeps, store: Store, target: PromptTarget): PromptText {
  switch (target.kind) {
    case "plan":
      return freshPlanPrompt(store, target.goal, null, deps.overrides);
    case "lesson":
      return freshLessonPrompt(deps, target.goal, target.conceptId);
    case "extension":
      return freshExtensionPrompt(store, target, deps.overrides);
    case "practice":
      return orRefused(freshPracticePrompt(store, target.conceptId, target.difficulty ?? 2, deps.overrides), GATHERED_FRESH);
    case "worksheet":
      return freshWorksheetPrompt(deps, store, target);
    case "checkpoint":
      throw new HttpError(400, "not_editable", CHECKS_NOT_EDITED);
    case "space_goals":
      if (offeredSections(store, target.goal.id).length === 0) throw new HttpError(409, "conflict", "This space has no document to recommend goals from.");
      return recommendPrompt(store, target.goal, deps.overrides);
    case "suggestions":
      if (store.concepts(target.goal.id).length === 0) throw new HttpError(409, "conflict", "Build and approve the roadmap first: resources are suggested for its concepts.");
      return suggestPrompt(store, target.goal, deps.overrides);
    case "syllabus":
      return orRefused(freshSyllabusPrompt(store, target.subfieldId, deps.overrides)?.prompt ?? null, NOTHING_TO_WRITE);
  }
}

function orRefused(prompt: PromptText | null, why: string): PromptText {
  if (!prompt) throw new HttpError(409, "no_prompt", why);
  return prompt;
}

function freshLessonPrompt(deps: ReadyDeps, goal: Goal, conceptId: string): PromptText {
  if (!deps.preparer) throw new HttpError(503, "state_unavailable", "Lessons aren't available.");
  const prompt = deps.preparer.freshLessonPrompt(goal.id, conceptId, null, deps.overrides);
  if (!prompt) throw new HttpError(409, "not_studyable", "A lesson can't be made about this concept now.");
  return prompt;
}

function freshExtensionPrompt(store: Store, target: Extract<PromptTarget, { kind: "extension" }>, overrides: PromptOverrides): PromptText {
  const base = store.currentPlan(target.goal.id);
  if (!base || base.status !== "approved") throw new HttpError(409, "no_plan", "Approve a roadmap first.");
  return extensionPrompt(extensionInputs(store, target.goal, base, target.targetLevel, target.targetNote, null), overrides);
}

/** A worksheet's request, as it was asked for, with its concepts checked again (they may have changed since). */
function worksheetAsked(deps: ReadyDeps, store: Store, target: Extract<PromptTarget, { kind: "worksheet" }>) {
  const body = MakeSchema.parse(worksheetRequest(store, store.worksheet(target.worksheetId)));
  const concepts = conceptsForWorksheet({ store, verifier: deps.verifier }, target.goal, body);
  return { body, concepts };
}

/** A worksheet's one problem writer's prompt, fresh: only a worksheet about one concept has one to edit. */
function freshWorksheetPrompt(deps: ReadyDeps, store: Store, target: Extract<PromptTarget, { kind: "worksheet" }>): PromptText {
  const { body, concepts } = worksheetAsked(deps, store, target);
  if (concepts.length !== 1) throw new HttpError(409, "several_concepts", "A worksheet over several concepts writes each one's problems with its own prompt: make it fresh or the same as last time.");
  return orRefused(freshWorksheetPrompts(store, target.goal, body, concepts, deps.overrides).get(concepts[0]!.id) ?? null, GATHERED_FRESH);
}

/** The queue's items building this again with a chosen prompt (one that failed, to be edited again). */
function itemPrompts(store: Store, target: PromptTarget): { id: string; prompt: PromptText }[] {
  const out: { id: string; prompt: PromptText }[] = [];
  for (const item of store.lessonQueue()) {
    if (!isItemOf(item, target)) continue;
    const chosen = store.queueItemPrompt(item.id);
    const prompt = chosen ? singleChosen(chosen) : null;
    if (prompt) out.push({ id: item.id, prompt });
  }
  return out;
}

function isItemOf(item: ReturnType<Store["lessonQueue"]>[number], target: PromptTarget): boolean {
  if (target.kind === "lesson") return item.kind === "lesson" && item.goalId === target.goal.id && item.conceptId === target.conceptId;
  if (target.kind === "plan") return item.kind === "plan" && item.goalId === target.goal.id;
  if (target.kind === "worksheet") return item.kind === "worksheet" && item.againOf === target.worksheetId;
  return false;
}

/** A chosen prompt as one prompt: a worksheet's, when it is about one concept. */
function singleChosen(chosen: ChosenPrompt): PromptText | null {
  if (!chosen.byConcept) return { system: chosen.system, user: chosen.user };
  const prompts = Object.values(chosen.byConcept);
  if (prompts.length !== 1) return null;
  return prompts[0]!;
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
 * An edited prompt put back together: its material only what the prompt it could start from was sent (the version
 * named, a fresh one, or an edit of it in the queue), never typed in; its own text within bounds. A check's is refused.
 */
function assembleEdit(deps: ReadyDeps, store: Store, target: PromptTarget, edit: EditedPieces): PromptText {
  if (target.kind === "checkpoint") throw new HttpError(400, "not_editable", CHECKS_NOT_EDITED);
  if (textLength(edit.system) + textLength(edit.user) > EDITED_TEXT_MAX) throw new HttpError(413, "too_long", "The edited prompt is too long.");
  const starts: PromptText[] = [freshPrompt(deps, store, target), ...itemPrompts(store, target).map((i) => i.prompt)];
  if (edit.fromRecordId !== null) {
    const from = singlePromptOf(store, target, recordOfTarget(store, target, edit.fromRecordId));
    if (from) starts.push(from);
  }
  const material = materialOf(starts);
  const used = new Map<string, number>();
  const system = assemble(edit.system, material, used);
  const user = assemble(edit.user, material, used);
  if (system.length + user.length > ASSEMBLED_MAX) throw new HttpError(413, "too_long", "The edited prompt is too long, with its material in it.");
  return { system, user };
}

/** An edited prompt as it is sent: a worksheet's for its one concept; a syllabus's for the levels there are to write now. */
function editedPrompt(deps: ReadyDeps, store: Store, target: PromptTarget, edit: EditedPieces): ChosenPrompt {
  const { system, user } = assembleEdit(deps, store, target, edit);
  const chosen: ChosenPrompt = { how: "edited", fromRecordId: edit.fromRecordId, system, user };
  return withWhatItIsFor(deps, store, target, chosen);
}

/** A chosen prompt with what it is for: a worksheet's one concept, a syllabus's levels to write now. */
function withWhatItIsFor(deps: ReadyDeps, store: Store, target: PromptTarget, chosen: ChosenPrompt): ChosenPrompt {
  if (target.kind === "syllabus") return { ...chosen, rungs: freshSyllabusPrompt(store, target.subfieldId, deps.overrides)!.rungs };
  if (target.kind !== "worksheet") return chosen;
  // (Only a worksheet about one concept is edited: the fresh prompt it is checked against says so.)
  const conceptId = worksheetAsked(deps, store, target).concepts[0]!.id;
  return { ...chosen, system: "", user: "", byConcept: { [conceptId]: { system: chosen.system, user: chosen.user } } };
}

/** The level a raised target's version was proposed for; null when it isn't kept. */
function extensionLevelOf(store: Store, recordId: number): string | null {
  const row = store.db.get<{ level: string }>("SELECT e.target_level AS level FROM build_records r JOIN plan_extensions e ON e.id = r.extension_id WHERE r.id = ?", recordId);
  return row?.level ?? null;
}

/** The line a fresh build adds for what was typed beside the choice: a focus (a lesson), changes (a roadmap, additions). */
function withAsked(store: Store, target: PromptTarget, user: string, asked: string | null): string {
  if (target.kind === "lesson") {
    const line = focusLine(asked);
    return line ? `${user}\n${line}` : user;
  }
  if (target.kind === "plan") {
    const line = feedbackLine(asked);
    return line ? `${user}\n\n${line}` : user;
  }
  if (target.kind === "extension") return `${user}${extensionFeedback(asked, store.pendingExtension(target.goal.id)?.extension ?? null)}`;
  return user;
}

/**
 * The version's prompt as it was sent, with what is typed now added as a fresh build adds it. One that can't be sent
 * again as it was (a PDF that can't be sent now, a syllabus's other levels) is refused. A worksheet's or a check's is
 * each concept's.
 */
async function samePrompt(deps: ReadyDeps, store: Store, target: PromptTarget, fromRecordId: number, asked: string | null): Promise<ChosenPrompt> {
  const record = recordOfTarget(store, target, fromRecordId);
  if (byConcept(target.kind)) {
    const prompts = conceptPromptsOf(store, record);
    if (Object.keys(prompts).length === 0) throw new HttpError(409, "no_prompt", "Nothing was kept of that version's prompt.");
    return { how: "same", fromRecordId, system: "", user: "", byConcept: prompts };
  }
  const prompt = mainPromptOf(record);
  if (!prompt) throw new HttpError(409, "no_prompt", "Nothing was kept of that version's prompt.");
  const why = await whyNotAgain(deps, store, target, prompt);
  if (why) throw new HttpError(409, why.code, why.reason);
  // Additions proposed for another level would be kept as if for this one.
  if (target.kind === "extension" && extensionLevelOf(store, fromRecordId) !== target.targetLevel) {
    throw new HttpError(409, "other_level", "Those additions were proposed for another level: propose them fresh for this one.");
  }
  const chosen: ChosenPrompt = { how: "same", fromRecordId, system: prompt.system, user: withAsked(store, target, prompt.user, asked) };
  return withWhatItIsFor(deps, store, target, chosen);
}

/**
 * The prompt a build again is to send, as the queue or the route keeps it; null for a fresh build. `asked`: the focus
 * (a lesson) or the changes (a roadmap, additions) typed beside the choice, which go with **Same as last time** as with
 * fresh.
 */
export async function resolvePromptChoice(deps: PromptsDeps, store: Store, target: PromptTarget, choice: PromptChoice | undefined, asked: string | null): Promise<ChosenPrompt | null> {
  if (!choice || choice.how === "fresh") return null;
  if (choice.how === "same") return samePrompt(await ready(deps), store, target, choice.fromRecordId, asked);
  return editedPrompt(await ready(deps), store, target, choice);
}

/** About four characters a token, as the app's estimates count text. */
function tokensOf(prompt: PromptText): number {
  return Math.ceil((prompt.system.length + prompt.user.length) / 4);
}

/** The calls a build of each kind makes with its main prompt, and what they are for: the estimate counts them by its length. */
function promptCalls(deps: ReadyDeps, store: Store, target: PromptTarget): { purpose: "practice" | "goals" | "sources" | "standing"; calls: [number, number] } {
  if (target.kind === "practice") return { purpose: "practice", calls: [1, 3] };
  if (target.kind === "worksheet") {
    // A worksheet's one concept is written a few problems at a time, each part as a practice set is.
    const writes = Math.ceil(worksheetAsked(deps, store, target).body.count / WRITE_AT_ONCE);
    return { purpose: "practice", calls: [writes, writes * 3] };
  }
  if (target.kind === "space_goals") return { purpose: "goals", calls: [1, 2] };
  if (target.kind === "suggestions") return { purpose: "sources", calls: [1, 2] };
  return { purpose: "standing", calls: [1, 2] };
}

/** Whether a lesson on the concept draws figures (FE4): its estimate counts them. */
function lessonDraws(store: Store, goal: Goal, conceptId: string): boolean {
  const concept = store.concepts(goal.id).find((c) => c.id === conceptId);
  return !!concept && subjectFit(goal, concept).figureSubjects.length > 0;
}

async function estimateFor(deps: ReadyDeps, store: Store, target: PromptTarget, tokens: number): Promise<Estimate | null> {
  const config = await loadConfig(deps.home ?? openmenteHome());
  if (!config.models.primary) return null;
  const ctx = { db: store.db, config, openrouter: deps.openrouterPrices };
  if (target.kind === "plan" || target.kind === "extension") return quickEstimate(() => estimatePlanPrompt(ctx, tokens));
  if (target.kind === "lesson") return quickEstimate(() => estimateSessionWithLesson(ctx, tokens, lessonDraws(store, target.goal, target.conceptId)));
  const { purpose, calls } = promptCalls(deps, store, target);
  return quickEstimate(() => estimatePromptCalls(ctx, purpose, calls, tokens));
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
  /** What it leaves out as not about the goal, in words (PO3); a fresh roadmap's only. */
  leftOut: string[];
}

function toEdit(start: PromptToEdit["start"], prompt: PromptText | null, recordId: number | null, version: number | null, leftOut: string[] = []): PromptToEdit {
  if (!prompt) return { available: true, start, recordId, version, system: [], user: [], tokens: 0, leftOut };
  return { available: true, start, recordId, version, system: piecesOf(prompt.system), user: piecesOf(prompt.user), tokens: tokensOf(prompt), leftOut };
}

/** The version an item's edit was taken from, if it is still kept. */
function versionOf(store: Store, recordId: number | null): number | null {
  if (recordId === null) return null;
  return recordOwner(store.db, recordId)?.version ?? null;
}

async function promptToEdit(deps: ReadyDeps, store: Store, target: PromptTarget, start: string, itemId: string | null): Promise<PromptToEdit | { available: false; reason: string }> {
  if (start === "fresh") {
    // What a fresh roadmap's prompt leaves out, worked out only here, where it is shown (PO3).
    const leftOut = target.kind === "plan" ? leftOutOf(store, target.goal) : [];
    return toEdit("fresh", freshPrompt(deps, store, target), null, null, leftOut);
  }
  if (start === "item") {
    const item = itemPrompts(store, target).find((i) => i.id === itemId);
    if (!item) throw new HttpError(404, "not_found", "That build isn't in the queue any more.");
    const fromRecordId = store.queueItemPrompt(item.id)?.fromRecordId ?? null;
    return toEdit("item", item.prompt, fromRecordId, versionOf(store, fromRecordId));
  }
  const last = lastPrompt(store, target);
  if (!last) return { available: false, reason: NO_LAST[target.kind] };
  const why = await whyNotAgain(deps, store, target, last.prompt);
  if (why) return { available: false, reason: why.reason };
  // (A worksheet over several concepts, or a check, is sent again by concept: there is no one prompt to show.)
  return toEdit("last", last.prompt, last.record.id, last.record.version);
}

/** Why **Edit…** isn't offered for a target (a check; a worksheet over several concepts; nothing to write), or null when it is. */
function whyNoEdit(deps: ReadyDeps, store: Store, target: PromptTarget): string | null {
  try {
    freshPrompt(deps, store, target);
    return null;
  } catch (err) {
    if (err instanceof HttpError) return err.message;
    throw err;
  }
}

const TARGET_LEVELS = ["familiar", "working", "proficient", "expert"] as const;
const Id = z.string().min(1).max(100);
const TargetFields = {
  goal: Id.optional(),
  concept: z.string().min(1).max(64).optional(),
  worksheet: Id.optional(),
  assessment: Id.optional(),
  subfield: z.string().min(1).max(80).optional(),
  level: z.enum(TARGET_LEVELS).optional(),
  note: z.string().trim().max(500).optional(),
  difficulty: z.coerce.number().int().min(1).max(3).optional(),
};
const TargetQuery = z.object(TargetFields);
type TargetAsk = z.infer<typeof TargetQuery>;
const EstimateSchema = z.strictObject({
  kind: z.enum(KINDS),
  ...TargetFields,
  difficulty: z.number().int().min(1).max(3).optional(),
  // (PX3's pages send a lesson's concept as `conceptId`.)
  conceptId: z.string().min(1).max(64).nullish(),
  fromRecordId: z.number().int().positive().nullable(),
  system: PiecesSchema,
  user: PiecesSchema,
});

function needed<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new HttpError(400, "bad_request", `Say which ${what}.`);
  return value;
}

/** A goal's concept, checked to be in it. */
function conceptOfGoal(store: Store, goal: Goal, conceptId: string | undefined): string {
  const id = needed(conceptId, "concept");
  if (!store.concepts(goal.id).some((c) => c.id === id)) throw new HttpError(404, "not_found", "That concept isn't in this goal.");
  return id;
}

/** What a request names to be built again, each checked to be what it says (a concept of the goal, a check of it, a subject). */
function targetFor(store: Store, kind: Kind, ask: TargetAsk): PromptTarget {
  if (kind === "syllabus") {
    const subfieldId = needed(ask.subfield, "subject");
    if (!store.db.get("SELECT 1 FROM subfields WHERE id = ?", subfieldId)) throw new HttpError(404, "not_found", "That subject isn't there.");
    return { kind, subfieldId };
  }
  if (kind === "worksheet") {
    const w = store.worksheet(needed(ask.worksheet, "worksheet"));
    return { kind, goal: store.getGoal(w.goalId), worksheetId: w.id };
  }
  if (kind === "checkpoint") {
    const a = store.db.get<{ id: string; goal_id: string }>("SELECT id, goal_id FROM assessments WHERE id = ?", needed(ask.assessment, "check"));
    if (!a) throw new HttpError(404, "not_found", "That check isn't there.");
    return { kind, goal: store.getGoal(a.goal_id), assessmentId: a.id };
  }
  const goal = store.getGoal(needed(ask.goal, "goal"));
  if (kind === "lesson") return { kind, goal, conceptId: conceptOfGoal(store, goal, ask.concept) };
  if (kind === "practice") return { kind, goal, conceptId: conceptOfGoal(store, goal, ask.concept), ...(ask.difficulty ? { difficulty: ask.difficulty } : {}) };
  if (kind === "extension") return { kind, goal, targetLevel: needed(ask.level, "level"), targetNote: ask.note || null };
  return { kind, goal };
}

/** Whose profile a fresh prompt is made from, for the page to say so; null for a syllabus, which is made from no one's. */
function learnerNameOf(store: Store, target: PromptTarget): string | null {
  const goal = goalOf(target);
  if (!goal) return null;
  return store.learnerOf(goal.id).name;
}

/**
 * GET  /api/prompts/{kind}?…&start=last|fresh|item&item= — the main step's prompt to edit, as pieces. `kind`: lesson
 *      (goal, concept), plan (goal), extension (goal, level, note), practice (goal, concept, difficulty), worksheet
 *      (worksheet), checkpoint (assessment), space_goals (goal), suggestions (goal), syllabus (subfield).
 *      `last`: the version there is (`available: false` with a reason when none was kept, or it can't be sent again);
 *      `fresh`: what a fresh build would send now; `item`: the edit a queue item was built with (**Edit again**). With
 *      the name of the learner whose profile it is made from, and `noEdit`: why **Edit…** isn't offered, or null.
 * POST /api/prompts/estimate { kind, …, fromRecordId, system, user } — what building with these pieces costs, its
 *      input counted from their length.
 * No model is called.
 */
export async function handlePrompts(given: PromptsDeps, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith("/api/prompts/")) return false;
  const store = given.store;
  if (!store) throw new HttpError(503, "state_unavailable", "Prompts aren't available.");
  const deps = await ready(given);
  try {
    const read = /^\/api\/prompts\/([a-z_]+)$/.exec(url.pathname);
    const kind = KINDS.find((k) => k === read?.[1]);
    if (kind && req.method === "GET") {
      const target = targetFor(store, kind, TargetQuery.parse(Object.fromEntries(url.searchParams)));
      const start = url.searchParams.get("start") ?? "last";
      const learnerName = learnerNameOf(store, target);
      const noEdit = whyNoEdit(deps, store, target);
      sendJson(res, 200, { ...(await promptToEdit(deps, store, target, start, url.searchParams.get("item"))), learnerName, noEdit });
      return true;
    }
    if (url.pathname === "/api/prompts/estimate" && req.method === "POST") {
      const body = EstimateSchema.parse(await readJsonBody(req, PROMPT_BODY_MAX));
      const target = targetFor(store, body.kind, { ...body, concept: body.concept ?? body.conceptId ?? undefined });
      const prompt = assembleEdit(deps, store, target, { how: "edited", fromRecordId: body.fromRecordId, system: body.system, user: body.user });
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
