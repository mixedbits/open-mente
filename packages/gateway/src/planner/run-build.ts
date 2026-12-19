import { loadConfig, type Config } from "../config.ts";
import { modelErrorMessage, throttleWriting } from "../api/plan-context.ts";
import { planningSourcesWithDocument } from "../goal/document.ts";
import { isScan, pdfToSend, planningPdf, readerIsKnown, SCAN_LOST, SCAN_NOT_READ, SCAN_UNSURE, type ReaderContext } from "../goal/pdf.ts";
import { CancelledError, ModelCallError, type Streamer } from "../models/runtime.ts";
import { checkPath, planningRules, planningSources } from "../space/space.ts";
import { fieldsWithProven, plannerKnown } from "../standing/next.ts";
import type { Goal, Store } from "../state/store.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import type { BuildEnd } from "./builds.ts";
import { withBuildRecord } from "../models/build-record.ts";
import { UNREADABLE_AFTER_EDIT, type ChosenPrompt } from "../models/chosen-prompt.ts";
import { keepRecord } from "../state/build-records.ts";
import type { OtherConcept } from "./draft.ts";
import type { PromptOverrides } from "../prompts/overrides.ts";
import { generatePlan, plannerSystem, PlannerError, type PlanOptions, type PlanProgress } from "./planner.ts";
import { plannerUserPrompt, type ParentTopic, type Source } from "./prompt.ts";
import { fieldsIn, relevantCandidates } from "./relevant.ts";
import { sortedFields, sortGoalFields } from "./goal-fields.ts";
import type { Field } from "../standing/ladders.ts";

/** What a build works with. */
export interface PlanBuildDeps {
  store: Store;
  streamer: Streamer;
  home: string;
  /** OpenRouter's list of models: which of them, and of OpenAI's, read PDFs (PF2). */
  openrouterPrices?: OpenRouterPrices | undefined;
}

/**
 * Builds a goal's roadmap draft and says how that ended (it never throws): what the queue is given to build with (QP1).
 * `prompt`: the planner's prompt chosen for it (PX3); none, a fresh one.
 */
export type PlanBuilder = (goal: Goal, feedback: string | null, signal: AbortSignal, onProgress: (p: PlanProgress) => void, prompt?: ChosenPrompt | null) => Promise<BuildEnd>;

/** A builder that reads the models as they are set when the build starts. */
export function planBuilder(deps: PlanBuildDeps): PlanBuilder {
  return async (goal, feedback, signal, onProgress, prompt) => {
    const config = await loadConfig(deps.home);
    if (!config.models.primary) return { type: "error", message: "Connect a model first." };
    return runPlanBuild(deps, config, goal, feedback, signal, onProgress, prompt ?? null);
  };
}

/** What a goal's roadmap is planned from, as the goal and the learner's other goals are now: the planner's request, but for the PDF. */
type PlanInputs = Pick<PlanOptions, "goal" | "profile" | "sources" | "material" | "check" | "feedback" | "known" | "others" | "covered" | "parent">;

function planInputs(store: Store, goal: Goal, feedback: string | null): PlanInputs {
  const check = checkPath(store, goal);
  const { sources, subject, fields } = relevanceOf(store, goal);
  return {
    goal,
    profile: store.learnerOf(goal.id),
    sources,
    material: planningRules(store, goal),
    ...(check ? { check } : {}),
    feedback,
    known: knownFor(store, goal, fields),
    others: othersFor(store, goal, subject, fields),
    covered: coveredFor(store, goal),
    parent: parentTopic(store, goal),
  };
}

/**
 * The prompt a fresh roadmap build would send the planner now (PX3), with `feedback`, without calling it, its
 * instructions those in use (`overrides`, PX5). A goal whose PDF itself is sent to a model that reads it sends this with
 * the document's text left out.
 */
export function freshPlanPrompt(store: Store, goal: Goal, feedback: string | null, overrides: PromptOverrides | undefined): { system: string; user: string } {
  return { system: plannerSystem(overrides).system, user: plannerUserPrompt(planInputs(store, goal, feedback)) };
}

/** What a goal is planned from, and what it is about (PO1). */
function relevanceOf(store: Store, goal: Goal) {
  // A research space is planned from its material, at the depth chosen (RS1).
  // A goal with a course document (D97) is planned from the whole of it, not from the first part typed into the goal's form.
  const sources = goal.space ? planningSources(store, goal) : planningSourcesWithDocument(store, goal.id);
  const subject = subjectOf(goal, sources);
  return { sources, subject, fields: fieldsOf(store, goal, subject) };
}

/**
 * Whether the goal must be sorted into fields by a model before it is planned (PO4): its words name none, and it
 * wasn't sorted for these words already. A research space is offered no other goals' concepts, so it isn't asked.
 */
export function needsFieldSort(store: Store, goal: Goal): boolean {
  if (goal.space) return false;
  const { subject, fields } = relevanceOf(store, goal);
  return fields.length === 0 && sortedFields(store.db, goal.id, subject) === null;
}

/** Sort the goal into fields with a model when its words don't tell (PO4). A failure plans with no fields, as before. */
async function sortFieldsIfNeeded(deps: PlanBuildDeps, config: Config, goal: Goal, signal: AbortSignal): Promise<void> {
  if (!needsFieldSort(deps.store, goal)) return;
  try {
    await sortGoalFields({ streamer: deps.streamer, config, signal, db: deps.store.db }, goal.id, relevanceOf(deps.store, goal).subject);
  } catch (err) {
    if (signal.aborted) throw err;
    console.error(`planner: the goal wasn't sorted into fields: ${(err as Error).message}`);
  }
}

/** At most this many goals are named in what was left out; the rest are counted. */
const NAMED_GOALS = 3;

/**
 * What the planner isn't told because it doesn't touch the goal (PO1), in words for the prompt's editor (PO3): other
 * goals' concepts, and the standing in other fields. A learner who wants one back can say so in their changes.
 */
export function leftOutOf(store: Store, goal: Goal): string[] {
  // Only worked out to be shown: a failure here never stops the prompt being shown or sent.
  try {
    return leftOut(store, goal);
  } catch (err) {
    console.error(`planner: what was left out wasn't worked out: ${(err as Error).message}`);
    return [];
  }
}

function leftOut(store: Store, goal: Goal): string[] {
  const { subject, fields } = relevanceOf(store, goal);
  if (!fields.length) return [];
  const out: string[] = [];
  // (A research space is offered no other goals' concepts at all.)
  const all = goal.space ? [] : candidatesOf(store, goal);
  const kept = new Set(relevantCandidates(subject, fields, all).map((c) => c.id));
  const dropped = all.filter((c) => !kept.has(c.id));
  if (dropped.length) {
    const goals = [...new Set(dropped.map((c) => c.goal))];
    const named = goals.slice(0, NAMED_GOALS).map((g) => JSON.stringify(g.slice(0, 80)));
    const more = goals.length > NAMED_GOALS ? ` and ${goals.length - NAMED_GOALS} more` : "";
    out.push(`${dropped.length} concept${dropped.length === 1 ? "" : "s"} of other goals that aren't about ${fields.join(" or ")}: from ${named.join(", ")}${more}.`);
  }
  const otherFields = fieldsWithProven(store, goal).filter((f) => !(fields as readonly string[]).includes(f));
  if (otherFields.length) out.push(`What you've proven in ${otherFields.join(", ")}.`);
  return out;
}

/** The build itself: asks the planner for a draft and saves it, and says how that ended. */
export async function runPlanBuild(
  deps: PlanBuildDeps,
  config: Config,
  goal: Goal,
  feedback: string | null,
  signal: AbortSignal,
  onProgress: (p: PlanProgress) => void,
  /**
   * The planner's prompt chosen for a build again (PX3): sent in place of the fresh one, with the goal's PDF attached
   * wherever a fresh build would attach it.
   */
  prompt: ChosenPrompt | null = null,
): Promise<BuildEnd> {
  const { store } = deps;
  try {
    const readers = { config, openrouter: deps.openrouterPrices };
    const pdf = await planningPdf(store, deps.home, readers, goal);
    // Nothing to read: planned without its document, the roadmap would only look as if it followed it.
    if (!pdf && isScan(store, goal)) return { type: "error", message: await whyNotSent(store, readers, goal) };
    // A prompt chosen as it is (PX3) is sent as it is: no fields to sort for it. Sorted before the build's record, whose
    // calls are the roadmap's own (its first is its prompt and its model, PX1).
    if (!prompt) await sortFieldsIfNeeded(deps, config, goal, signal);
    // Every step of writing it is recorded (PX1), and kept with the draft once it is saved.
    const built = await withBuildRecord(() => generatePlan({
      ...planInputs(store, goal, feedback),
      streamer: deps.streamer,
      config,
      pdf,
      prompt,
      signal,
      onProgress: throttleWriting(onProgress),
    }));
    const { sentPdf, ...result } = built.value;
    if (signal.aborted) return { type: "cancelled" };
    if (!canStillTakeDraft(store, goal)) return { type: "cancelled" };
    const plan = store.saveDraftPlan(goal.id, { ...result, feedback });
    keepRecord(store.db, { kind: "plan", goalId: goal.id, subject: goal.id, planId: plan.id, model: result.model, steps: built.steps, how: prompt?.how ?? "fresh", fromRecordId: prompt?.fromRecordId ?? null });
    store.addJournal(goal.id, "plan", `Draft roadmap generated by ${result.model}${pdfNote(!!pdf, sentPdf)}.`);
    return { type: "done", plan };
  } catch (err) {
    // Cancelled: nothing is saved and nothing is logged as a failure.
    if (err instanceof CancelledError || signal.aborted) return { type: "cancelled" };
    if (err instanceof PlannerError) return { type: "error", message: plannerErrorMessage(err, prompt), problems: err.problems };
    if (err instanceof ModelCallError) return { type: "error", message: modelErrorMessage(err) };
    console.error("[gateway] planning failed", err);
    return { type: "error", message: "Planning failed unexpectedly." };
  }
}

/** Why the planner's drafts couldn't be used: after an edit to its prompt, that the edit may be why (PX3). */
function plannerErrorMessage(err: PlannerError, prompt: ChosenPrompt | null): string {
  if (prompt?.how === "edited") return UNREADABLE_AFTER_EDIT.plan;
  return err.message;
}

/** Why a goal's scan isn't being sent. */
async function whyNotSent(store: Store, readers: ReaderContext, goal: Goal): Promise<string> {
  if (await pdfToSend(store, readers, goal)) return SCAN_LOST;
  return (await readerIsKnown(readers)) ? SCAN_NOT_READ : SCAN_UNSURE;
}

/** For the journal: whether the model was sent the goal's PDF, when it was to be (D133). */
function pdfNote(wanted: boolean, sent: boolean): string {
  if (!wanted) return "";
  return sent ? " from your PDF" : " from your document's text (the PDF itself couldn't be sent)";
}

/**
 * Nobody may have been watching while the draft was built: the goal can have been deleted, or an
 * earlier draft approved, meanwhile. Then there's nothing to save this draft to.
 */
function canStillTakeDraft(store: Store, goal: Goal): boolean {
  try {
    const now = store.getGoal(goal.slug);
    return now.id === goal.id && store.concepts(goal.id).length === 0;
  } catch {
    return false;
  }
}

/** Topics of the draft being replaced that a goal of the learner's covers (D96): the planner is asked to keep them by name. */
function coveredFor(store: Store, goal: Goal): { title: string; goal: string }[] {
  const plan = store.currentPlan(goal.id);
  if (plan?.status !== "draft") return [];
  const out = [];
  for (const c of plan.plan.draft.concepts) {
    if (!c.coveredBy) continue;
    try {
      out.push({ title: c.title, goal: store.getGoal(c.coveredBy).statement });
    } catch {
      // that goal is gone: nothing covers the topic any more
    }
  }
  return out;
}

/** How much of each source is read for the goal's subject: a course document's start says what it is about. */
const SUBJECT_CHARS = 4000;

/** The learner's own words about the goal. */
function ownWords(goal: Goal): string {
  return [goal.statement, goal.why, goal.targetNote, goal.selfEstimateNote, goal.context].filter(Boolean).join("\n");
}

/** What the goal is about, in the learner's words and the start of its sources (PO1). */
function subjectOf(goal: Goal, sources: readonly Source[]): string {
  return [ownWords(goal), ...sources.map((s) => s.text.slice(0, SUBJECT_CHARS))].join("\n");
}

/**
 * The goal's fields: by the learner's own words, and only when those name none, by its sources too. A course
 * document's prose says "program", "history" and "writing" whatever its subject.
 */
function fieldsOf(store: Store, goal: Goal, subject: string): Field[] {
  const own = fieldsIn(ownWords(goal));
  if (own.length) return own;
  const fromSources = fieldsIn(subject);
  if (fromSources.length) return fromSources;
  // Neither tells: the fields a model sorted it into, for these words (PO4), if it was asked.
  return sortedFields(store.db, goal.id, subject) ?? [];
}

/**
 * What the learner's other goals already contain, for the planner (D93): their own concepts, each
 * with a code (not this goal's own family: `sameAsCandidates` leaves it out), those that touch this
 * goal's subject only (PO1). Not for a research space, which is read, not planned. A failure here
 * never blocks planning.
 */
function othersFor(store: Store, goal: Goal, subject: string, fields: readonly string[]): OtherConcept[] {
  if (goal.space) return [];
  try {
    return relevantCandidates(subject, fields, candidatesOf(store, goal)).map((c, i) => ({
      code: `S${i + 1}`,
      conceptId: c.id,
      title: c.title,
      goal: c.goal,
      standing: standingOf(c),
    }));
  } catch (err) {
    console.error(`planner: other goals' concepts skipped: ${(err as Error).message}`);
    return [];
  }
}

/** The concepts of the learner's other goals, each with its goal and field. */
function candidatesOf(store: Store, goal: Goal) {
  return store.sameAsCandidates(goal.id).flatMap((group) => group.concepts.map((c) => ({ ...c, goal: group.goal.statement, field: fieldOf(store, c.id) })));
}

/** The field a concept was sorted into (K1); null until its roadmap's concepts are sorted. */
function fieldOf(store: Store, conceptId: string): string | null {
  return store.db.get<{ field: string }>("SELECT s.field FROM concepts c JOIN subfields s ON s.id = c.subfield_id WHERE c.id = ?", conceptId)?.field ?? null;
}

/** Where the learner stands on a concept of another goal, in a few words for the planner. */
function standingOf(concept: { status: string; estimate: number | null }): string {
  if (concept.status === "mastered") return "mastered";
  if (concept.status === "proficient") return "proficient";
  if (concept.estimate === null) return "not started";
  return `in progress, ${Math.round(concept.estimate * 100)}%`;
}

/** What the learner has proven, for the planner; a failure here never blocks planning. */
function knownFor(store: Store, goal: Goal, fields: readonly string[]): string | null {
  try {
    return plannerKnown(store, goal, new Date(), fields);
  } catch (err) {
    console.error(`standing: planner context skipped: ${(err as Error).message}`);
    return null;
  }
}

/** For a sub-goal's planner: where it sits in the roadmap above it (H2). */
function parentTopic(store: Store, goal: Goal): ParentTopic | null {
  if (!goal.parentGoalId || !goal.parentConceptId) return null;
  const siblings = store.concepts(goal.parentGoalId);
  const self = siblings.find((c) => c.id === goal.parentConceptId);
  if (!self) return null;
  return {
    path: [...store.ancestors(goal.id).map((g) => g.statement)],
    title: self.title,
    criteria: self.masteryCriteria,
    earlier: siblings.slice(0, siblings.indexOf(self)).map((c) => c.title).slice(-25),
    later: siblings.slice(siblings.indexOf(self) + 1).map((c) => c.title).slice(0, 25),
  };
}
