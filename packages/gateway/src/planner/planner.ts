import type { CourseRows } from "./outline.ts";
import type { Context } from "@openclaw/ai";
import type { Config } from "../config.ts";
import type { PlanPdf } from "../goal/pdf.ts";
import { chainFor, resolveTarget, streamWithFallback, type ModelTarget, type Streamer } from "../models/runtime.ts";
import type { Goal, Profile } from "../state/store.ts";
import { DraftSchema, draftStudyHours, extractJson, resolveSameAs, validateDraft, type Draft, type OtherConcept } from "./draft.ts";
import { PLANNER_SYSTEM, plannerUserPrompt, repairPrompt, type ParentTopic, type Source } from "./prompt.ts";
import { timeFit, type TimeFit } from "./timefit.ts";
import { z } from "zod";
import { withUsage } from "../usage/scope.ts";
import { recordCodeStep, withTemplate } from "../models/build-record.ts";
import { constantSystem, type PromptOverrides } from "../prompts/overrides.ts";
import type { ChosenPrompt } from "../models/chosen-prompt.ts";

export type PlanProgress =
  | { stage: "thinking" }
  | { stage: "writing"; chars: number }
  | { stage: "checking" }
  | { stage: "repairing"; attempt: number; problems: string[] };

export interface PlanResult {
  draft: Draft;
  timeFit: TimeFit;
  model: string;
  attempts: number;
  /** The model was sent the PDF itself (D133), not its text. */
  sentPdf: boolean;
}

export class PlannerError extends Error {
  readonly problems: string[];
  constructor(message: string, problems: string[] = []) {
    super(message);
    this.problems = problems;
  }
}

/** Planning needs room: a full roadmap is several thousand tokens, plus thinking. */
const PLANNER_MAX_TOKENS = 32_000;
export const MAX_REPAIRS = 2;

function parse(text: string, check?: (draft: Draft) => string[]): { draft?: Draft; problems: string[] } {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch (err) {
    return { problems: [(err as Error).message] };
  }
  const parsed = DraftSchema.safeParse(raw);
  if (!parsed.success) {
    return { problems: parsed.error.issues.slice(0, 15).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  }
  return { draft: parsed.data, problems: [...validateDraft(parsed.data), ...(check?.(parsed.data) ?? [])] };
}

/** What checking a reply found, as the record of the build says it (PX1). */
function checkFound(read: boolean, problems: readonly string[], canRepair: boolean): string {
  if (read && problems.length === 0) return "The draft can be read, and its checks pass.";
  const shown = problems.slice(0, 3).join("; ");
  const more = problems.length > 3 ? ` (and ${problems.length - 3} more)` : "";
  const next = canRepair ? " Asked to repair it." : "";
  return `${problems.length} problem${problems.length === 1 ? "" : "s"}: ${shown}${more}.${next}`;
}

/**
 * Generate a roadmap draft with the planner model chain (role "planner" → primary → fallbacks).
 * The model proposes; code validates structure and asks for repairs; code computes time fit.
 */
export interface PlanOptions {
  streamer: Streamer;
  config: Config;
  goal: Goal;
  profile: Profile | null;
  sources: Source[];
  /** The goal's PDF, to send in place of its text where the model can read it (D133). */
  pdf?: PlanPdf | null;
  feedback?: string | null;
  /** What the learner has already proven, from their standing (K5). */
  known?: string | null;
  /** A sub-goal (H2): the larger goal and the roadmap item this one expands. */
  parent?: ParentTopic | null;
  /** A research space (RS1): the rules for planning a path through the material given as `sources`. */
  material?: string | null;
  /** What the learner's other goals already contain (D93): a concept the roadmap needs that is one of these is marked as the same, not planned again. */
  others?: readonly OtherConcept[] | null;
  /** Topics of the roadmap being replaced that a goal of the learner's covers (D96). */
  covered?: readonly { title: string; goal: string }[] | null;
  /** More that a draft must satisfy (a space: every concept names real sections); problems go back to the model like any other. */
  check?: (draft: Draft) => string[];
  onProgress?: (p: PlanProgress) => void;
  signal?: AbortSignal;
  resolve?: (ref: string, config: Config) => Promise<ModelTarget>;
  today?: Date;
  /** The planner's prompt chosen for a build again (PX3), in place of one made from the above; its repairs build on it. */
  prompt?: ChosenPrompt | null;
}

export function generatePlan(opts: PlanOptions): Promise<PlanResult> {
  const fresh = plannerSystem(opts.config.prompts);
  // A fresh roadmap's record says which instructions it was made from (PX5).
  const template = opts.prompt ? null : fresh.template;
  return withUsage({ purpose: "plan", role: "planner", goalId: opts.goal.id }, () => withTemplate(template, fresh.system, () => planWithRepairs(opts)));
}

/** The planner's instructions a fresh roadmap sends (PX5): the app's, or the ones changed in Settings. */
export function plannerSystem(overrides: PromptOverrides | undefined) {
  return constantSystem("plan", PLANNER_SYSTEM, overrides);
}

/** One request to the planner's model: the goal and what it is planned from, then what to repair, if anything. */
function requestFor(opts: PlanOptions, repair: string): Context {
  if (opts.prompt) return { systemPrompt: opts.prompt.system, messages: [{ role: "user", content: opts.prompt.user + repair, timestamp: Date.now() }] };
  return { systemPrompt: plannerSystem(opts.config.prompts).system, messages: [{ role: "user", content: plannerUserPrompt(opts) + repair, timestamp: Date.now() }] };
}

async function planWithRepairs(opts: PlanOptions): Promise<PlanResult> {
  const chain = chainFor(opts.config, "planner");
  const progress = opts.onProgress ?? (() => {});
  // What the last reply has to have fixed, under the same request.
  let repair = "";
  let lastProblems: string[] = [];
  let pdf = opts.pdf ?? null;

  for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
    let chars = 0;
    const result = await streamWithFallback(
      opts.streamer,
      chain,
      opts.config,
      requestFor(opts, repair),
      (d) => {
        chars += d.length;
        progress({ stage: "writing", chars });
      },
      opts.resolve ?? resolveTarget,
      {
        maxTokens: PLANNER_MAX_TOKENS,
        onThinking: () => progress({ stage: "thinking" }),
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(pdf ? { pdf: { name: pdf.name, data: pdf.data, pages: pdf.pages, readers: pdf.readers, only: pdf.only, context: requestFor({ ...opts, sources: pdf.sources }, repair) } } : {}),
      },
    );
    // Refused, or answered by a model that can't read it: a repair doesn't send it again.
    if (!result.sentPdf) pdf = null;

    progress({ stage: "checking" });
    const parsed = parse(result.text, opts.check);
    const problems = parsed.problems;
    // Which of the learner's other concepts the model pointed at is settled by code, not taken on its word.
    // (Which goal covers a topic is the learner's doing, D96: nothing the planner writes there is kept.)
    const draft = parsed.draft ? resolveSameAs({ ...parsed.draft, concepts: parsed.draft.concepts.map((c) => ({ ...c, coveredBy: null })) }, opts.others ?? []) : undefined;
    recordCodeStep("Check the roadmap", checkFound(!!draft, problems, attempt < MAX_REPAIRS));
    if (draft && problems.length === 0) {
      const profileWeeklyHours = (opts.profile?.slots ?? []).reduce((s, x) => s + x.minutes, 0) / 60;
      return {
        draft,
        timeFit: timeFit({
          studyHours: draftStudyHours(draft.concepts),
          weeklyHours: opts.goal.weeklyHours,
          deadline: opts.goal.deadline,
          profileWeeklyHours,
          ...(opts.today ? { today: opts.today } : {}),
        }),
        model: result.ref,
        attempts: attempt + 1,
        sentPdf: result.sentPdf,
      };
    }
    if (result.stopReason === "length") {
      problems.unshift("Your reply was cut off before it finished. Use fewer, larger concepts and shorter text.");
    }
    lastProblems = problems;
    if (attempt < MAX_REPAIRS) {
      progress({ stage: "repairing", attempt: attempt + 1, problems });
      repair = `\n\n${repairPrompt(result.text, problems)}`;
    }
  }
  throw new PlannerError(
    `The model couldn't produce a valid roadmap after ${MAX_REPAIRS + 1} tries. A stronger planner model usually fixes this.`,
    lastProblems,
  );
}

/** Shape stored in the plans table. */
export const StoredPlanSchema = z.object({
  draft: DraftSchema,
  timeFit: z.custom<TimeFit>(),
  model: z.string(),
  /** Made by code from a course's CSV (SC1), not by a model: `model` is empty. */
  madeFrom: z.literal("csv").optional(),
  /** With `madeFrom`: each lesson's links and file names, by its concept key, to download once it is approved (SC2a). */
  resources: z.record(z.string(), z.array(z.string().max(2000)).max(8)).optional(),
  /** With `resources`: each lesson's pages of its PDF, where its row gives them (SC2b). */
  pages: z.record(z.string(), z.string().max(20)).optional(),
  /** With `madeFrom`: its due dates, homework rows and exam rows (SC3), by concept key. */
  course: z.custom<CourseRows>().optional(),
  /** With `madeFrom`: the planner filled in what the rows left out (SC1b); `model` is the planner's. */
  filled: z.boolean().optional(),
  attempts: z.number(),
  feedback: z.string().nullish(),
});
export type StoredPlan = z.infer<typeof StoredPlanSchema>;
