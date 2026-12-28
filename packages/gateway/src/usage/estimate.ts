import { pluginEstimate } from "../plugins/taking-part.ts";
import type { Config, Role } from "../config.ts";
import { chainFor } from "../models/runtime.ts";
import { parseModelRef } from "../models/refs.ts";
import type { Db } from "../state/db.ts";
import { costOf, resolvePrice, type OpenRouterPrices, type Price } from "./prices.ts";
import { FIGURE_RETRY_INPUT_TOKENS } from "../draw/figure-revise.ts";
import { FIGURE_OUTPUT_TOKENS, LESSON_FIGURE_LOOKS, LESSON_FIGURE_RULE_TOKENS, LESSON_FIGURES_MOST, SUBJECT_GUIDANCE_TOKENS } from "../draw/figure-rule.ts";
import { LOOK_MAY_ADD_INPUT, LOOK_MAY_ADD_OUTPUT } from "../draw/figure-look.ts";
import { FIGURE_LOOK_INPUT_TOKENS, FIGURE_LOOK_OUTPUT_TOKENS } from "../draw/figure-look.ts";
import { currentUsageScope, type Purpose } from "./scope.ts";

/** Tokens for one model call. Output includes thinking: current Claude models always think. */
export interface TokenProfile {
  input: number;
  output: number;
  cacheRead: number;
}

/** Which role's model does each job (DESIGN §6). */
export const ROLE_FOR: Record<Purpose, Role | null> = {
  plan: "planner",
  lesson: "tutor",
  tutor: "tutor",
  practice: "drill",
  grade: "grader",
  diagnose: "grader",
  answer_check: "grader",
  proofs: "grader",
  integrity: "grader",
  standing: "planner",
  transcript: "grader",
  sources: "tutor",
  goals: "tutor",
  handwriting: "tutor",
  assignment_page: "tutor",
  checks: "tutor",
  figures: "tutor",
  figure_retry: "tutor",
  figure_look: "tutor",
  copy_changes: "tutor",
  tutor_sources: "tutor",
  goal_fields: "planner",
  course_fill: "planner",
  lesson_guided: "tutor",
  space_document: "tutor",
  test: null,
};

/**
 * Starting profiles, measured in e2e runs (Claude Haiku 5.5, 2026-12-01) and rounded up for
 * models that think longer. Replaced by the learner's own averages once there are enough calls.
 */
export const DEFAULT_PROFILES: Record<Exclude<Purpose, "test">, TokenProfile> = {
  plan: { input: 2500, output: 9000, cacheRead: 0 },
  /** Input: about what a typical call sent in real use by 2026-12-27, as for practice and grade. The figures rules are added where a lesson draws. */
  lesson: { input: 4500, output: 5000, cacheRead: 0 },
  practice: { input: 2700, output: 5000, cacheRead: 0 },
  grade: { input: 1200, output: 600, cacheRead: 0 },
  diagnose: { input: 700, output: 400, cacheRead: 0 },
  answer_check: { input: 900, output: 500, cacheRead: 0 },
  /** Working out a lesson's check problem answers again from the questions alone (LQ2). Estimated, not yet measured. */
  proofs: { input: 900, output: 500, cacheRead: 0 },
  integrity: { input: 1200, output: 300, cacheRead: 0 },
  tutor: { input: 1500, output: 700, cacheRead: 0 },
  /** Sorting concepts into fields, a subfield's rung syllabi, matching concepts to them (K1). Estimated, not yet measured. */
  standing: { input: 1500, output: 2500, cacheRead: 0 },
  /** Noting what a session showed about the learner (K4). Estimated, not yet measured. */
  transcript: { input: 1500, output: 400, cacheRead: 0 },
  /** Suggesting well-known sources for a goal's concepts (N1). Estimated, not yet measured. */
  sources: { input: 1200, output: 900, cacheRead: 0 },
  /** Recommending goals for a space's document (RN3b), without the document's map (added per call). Estimated, not yet measured. */
  goals: { input: 600, output: 1200, cacheRead: 0 },
  /** Reading a photo of handwritten work (PH2): the picture is most of the input. Estimated, not yet measured. */
  handwriting: { input: 2200, output: 600, cacheRead: 0 },
  /** Copying a page of an assignment from its picture (HW1b): the same, with a page of text out. Estimated, not yet measured. */
  assignment_page: { input: 2200, output: 1500, cacheRead: 0 },
  /** Writing more check questions while checking (CK2). Estimated, not yet measured. */
  checks: { input: 1200, output: 1100, cacheRead: 0 },
  /** Fixing a lesson's geometry figures that disagree with their labels (GM3). Estimated, not yet measured. */
  figures: { input: 1000, output: 800, cacheRead: 0 },
  /** The one retry of a tutor's figure the engine flagged (FE4): its instructions with the figures help, the figure and the engine's notes in, a figure out, at the high end. */
  figure_retry: { input: FIGURE_RETRY_INPUT_TOKENS, output: FIGURE_OUTPUT_TOKENS, cacheRead: 0 },
  /**
   * A tutor's look at its figure (D166): its rules and the kind's help, the request, the spec, the notes and the
   * drawing in; FINE or a fixed figure out, with its thinking at high effort. Estimated, not yet measured.
   */
  figure_look: { input: FIGURE_LOOK_INPUT_TOKENS, output: FIGURE_LOOK_OUTPUT_TOKENS, cacheRead: 0 },
  /**
   * A change to a research copy (RT3, RT8): each call's input is counted where it is estimated; this is its reply, a
   * few rules and edits with the model's thinking (a rule names a kind of edit once for the whole copy). Estimated, not
   * yet measured; the high end of a change's estimate adds a reply that writes every block again.
   */
  copy_changes: { input: 2000, output: 1500, cacheRead: 0 },
  /** **Sources** on a research tutor's answer (RT7): its input is counted where it is estimated; this is a quote for each of its sentences. Estimated, not yet measured. */
  tutor_sources: { input: 1500, output: 400, cacheRead: 0 },
  /** Sorting a goal its words can't place into fields before its roadmap (PO4): a short request, a list of one or two names. */
  goal_fields: { input: 400, output: 40, cacheRead: 0 },
  /** Filling in a CSV course's lessons (SC1b): the instructions; each lesson adds its own (see planner/fill-in.ts). Estimated, not yet measured. */
  course_fill: { input: 900, output: 300, cacheRead: 0 },
  /** A guided lesson's frame (GU1b): the instructions; its readings are counted where it is estimated (session/guided.ts); its worked examples (GU4). Estimated, not yet measured. */
  lesson_guided: { input: 1000, output: 3000, cacheRead: 0 },
  /** Writing a new Markdown document in a research space (RT10b): the request and format rules in, a bounded document out. Estimated, not yet measured. */
  space_document: { input: 2500, output: 3000, cacheRead: 0 },
};

/** Model calls per study session: [low, high]. Replaced by history once two sessions are done. */
export const DEFAULT_SESSION_CALLS: Partial<Record<Purpose, [number, number]>> = {
  lesson: [1, 1.5],
  practice: [1, 2],
  grade: [2, 3],
  diagnose: [0, 1],
  answer_check: [0, 1],
  // A lesson's check problems are worked out again independently; a lesson with more check questions may make two (LQ2).
  proofs: [0, 2],
  // A lesson may ask for a check question for an objective it left without one (LQ1).
  checks: [0, 1],
  tutor: [0, 2],
  transcript: [1, 1],
};

/** Calls per roadmap build: one, plus repair rounds. */
const PLAN_CALLS: [number, number] = [1, 2];

/** How far real use strays from the estimate, before and after calibration. */
const SPREAD = { default: [0.6, 1.8], calibrated: [0.8, 1.3] } as const;
const MIN_SAMPLES = 3;

export interface Estimate {
  tokens: [number, number];
  /** null when some model in the estimate has no known price. */
  costUsd: [number, number] | null;
  /** Models (provider/model) the estimate couldn't price. */
  unpriced: string[];
  /** Models in the estimate that cost nothing (on this computer, or priced at $0): beside a paid one, the page says what the price is for. */
  free: string[];
  /** Based on the learner's own history rather than defaults. */
  calibrated: boolean;
  /** Which model each role in the estimate uses. */
  models: Partial<Record<Role, string>>;
}

export interface EstimateContext {
  db: Db;
  config: Config;
  /** The goal the work is for, whose plugins may add to it; `any` when it may be any of them. */
  goalId?: string;
  openrouter?: OpenRouterPrices | undefined;
  /** When to start counting history (calibration uses the last 90 days). */
  since?: string;
}

export interface Part {
  purpose: Exclude<Purpose, "test">;
  calls: [number, number];
  /**
   * Which of the job's past calls say what this one costs, for a tutor's reply (FX7): a lesson's, or any beside a
   * lesson and a research space's. (A research question carries whole documents, many times what the others do.)
   */
  among?: "lesson" | "plain";
  /** Input tokens each call carries on top of the job's usual prompt (material it is given to read). */
  extraInput?: number;
  /**
   * The same, for material that the learner's own history will come to include (a course document's
   * pages in every lesson, D97): added only until the estimate goes by that history, so it isn't counted twice.
   */
  extraUntilCalibrated?: number;
  /** All the input tokens of a call that the learner's history says nothing of (one carrying a PDF): used in place of the usual input. */
  wholeInput?: number;
  /** Input tokens of a call read from the provider's cache, and written to it, when known (a copy sent whole, RT1): used in place of the usual. */
  /** `measured`: as the last such call was billed, not guessed from the text: the estimate doesn't spread it. */
  cache?: { read: number; write: number; measured?: boolean };
  /** Output tokens each call may write on top of the job's usual reply (text it may give back, as a fix to a copy can). */
  extraOutput?: number;
  /**
   * The same, only until the estimate goes by the learner's history, which already says it: less when negative (a
   * research tutor's reply, no longer cited unless asked, RT7).
   */
  extraOutputUntilCalibrated?: number;
  /** Input tokens a call carries only sometimes (the sketch help, in a turn that asks for a picture, SK2): counted at the high end. */
  mayAddInput?: number;
  /** Output tokens a call writes only sometimes (a change to the lesson at the end of a tutor's reply, LC1): counted at the high end. */
  mayAddOutput?: number;
}

/**
 * Jobs whose calls changed in kind on a day: only their calls since then, and only the latest few, say what one costs
 * now. A change to a copy wrote an edit for every block until rules (RT8, made when this was written): its replies
 * before them were tens of times longer, and would keep its estimate high for months.
 */
const RECENT_ONLY: Partial<Record<Purpose, { since: string; last: number }>> = {
  copy_changes: { since: "2026-12-18T09:30:00.000Z", last: 10 },
};

/** The past calls a part goes by, as a condition on `model_calls`. (A deleted goal's are left out: it may have been a research space.) */
const AMONG = {
  lesson: "AND session_id IS NOT NULL",
  plain: "AND session_id IS NULL AND (goal_id IS NULL OR goal_id IN (SELECT id FROM goals WHERE space = 0))",
} as const;

/** Average tokens per finished call for a job: this model's history, else any model's, else the default. (A call that carried a PDF is left out: the file's pages are counted apart.) */
function profileFor(ctx: EstimateContext, purpose: Exclude<Purpose, "test">, ref: string | undefined, among?: Part["among"]): { profile: TokenProfile; calibrated: boolean } {
  const recent = RECENT_ONLY[purpose];
  const days = ctx.since ?? new Date(Date.now() - 90 * 86_400_000).toISOString();
  const since = recent && recent.since > days ? recent.since : days;
  const latest = recent ? `ORDER BY ts DESC LIMIT ${recent.last}` : "";
  const parsed = ref ? parseModelRef(ref) : null;
  const avg = (byModel: boolean) =>
    ctx.db.get<{ n: number; input: number; output: number; cacheRead: number }>(
      `SELECT COUNT(*) AS n, AVG(input + cache_write) AS input, AVG(output) AS output, AVG(cache_read) AS cacheRead
       FROM (SELECT * FROM model_calls WHERE purpose = ? AND status = 'ok' AND pdf_pages IS NULL AND ts >= ? ${among ? AMONG[among] : ""} ${byModel ? "AND provider = ? AND model = ?" : ""} ${latest})`,
      ...(byModel && parsed ? [purpose, since, parsed.provider, parsed.model] : [purpose, since]),
    );
  for (const row of [parsed ? avg(true) : undefined, avg(false)]) {
    if (row && row.n >= MIN_SAMPLES) return { profile: { input: row.input, output: row.output, cacheRead: row.cacheRead }, calibrated: true };
  }
  return { profile: DEFAULT_PROFILES[purpose], calibrated: false };
}

/** Calls per session from finished sessions, when there are at least two. */
function sessionCalls(ctx: EstimateContext): { calls: Partial<Record<Purpose, [number, number]>>; calibrated: boolean } {
  // The last 20 finished sessions that made model calls, with their calls per job.
  const rows = ctx.db.all<{ sessionId: string; purpose: Purpose; n: number }>(
    `SELECT c.session_id AS sessionId, c.purpose AS purpose, COUNT(*) AS n
     FROM model_calls c JOIN sessions s ON s.id = c.session_id
     WHERE s.id IN (SELECT id FROM sessions WHERE status = 'done' ORDER BY ended_at DESC LIMIT 20) AND c.purpose IS NOT NULL
     GROUP BY c.session_id, c.purpose`,
  );
  const sessions = new Set(rows.map((r) => r.sessionId));
  if (sessions.size < 2) return { calls: DEFAULT_SESSION_CALLS, calibrated: false };
  const calls: Partial<Record<Purpose, [number, number]>> = {};
  for (const purpose of new Set(rows.map((r) => r.purpose))) {
    // A session that didn't do a job counts as zero calls for it.
    const counts = [...sessions].map((id) => rows.find((r) => r.sessionId === id && r.purpose === purpose)?.n ?? 0);
    calls[purpose] = [Math.min(...counts), Math.max(...counts)];
  }
  return { calls, calibrated: true };
}

async function estimateParts(ctx: EstimateContext, parts: Part[], multiplier: [number, number] = [1, 1], extraCalibrated = true): Promise<Estimate> {
  // Work whose goal isn't said may be any goal's: what plugins could add to it is counted, rather than left out.
  const goalId = ctx.goalId ?? currentUsageScope().goalId ?? "any";
  parts = parts.map((part) => {
    const plugins = pluginEstimate(goalId, part.purpose);
    if (!plugins) return part;
    return { ...part, calls: [part.calls[0], part.calls[1] * (1 + plugins.calls)], mayAddInput: (part.mayAddInput ?? 0) + Math.ceil(plugins.chars / 4) };
  });
  const prices = new Map<string, Price | null>();
  const models: Partial<Record<Role, string>> = {};
  let tokens: [number, number] = [0, 0];
  let cost: [number, number] = [0, 0];
  const unpriced = new Set<string>();
  const free = new Set<string>();
  let calibrated = extraCalibrated;

  for (const part of parts) {
    const role = ROLE_FOR[part.purpose];
    const ref = role ? chainFor(ctx.config, role)[0] : undefined;
    if (role && ref) models[role] = ref;
    const usual = profileFor(ctx, part.purpose, ref, part.among);
    const usualInput = usual.profile.input + (part.extraInput ?? 0) + (usual.calibrated ? 0 : (part.extraUntilCalibrated ?? 0));
    const profile = {
      ...usual.profile,
      input: part.wholeInput ?? usualInput,
      output: Math.max(0, usual.profile.output + (part.extraOutput ?? 0) + (usual.calibrated ? 0 : (part.extraOutputUntilCalibrated ?? 0))),
      cacheRead: part.cache?.read ?? usual.profile.cacheRead,
    };
    const cacheWrite = part.cache?.write ?? 0;
    const c = usual.calibrated;
    calibrated &&= c;
    const spread = c ? SPREAD.calibrated : SPREAD.default;
    // What is known of the cache is counted as it is, once a call; the rest strays as estimates do.
    const known = part.cache?.measured ? { read: profile.cacheRead, write: cacheWrite } : { read: 0, write: 0 };
    const rest = { ...profile, cacheRead: profile.cacheRead - known.read, cacheWrite: cacheWrite - known.write };
    const times = [part.calls[0] * multiplier[0], part.calls[1] * multiplier[1]] as const;
    const per = rest.input + rest.output + rest.cacheRead + rest.cacheWrite;
    const mayAdd = part.mayAddInput ?? 0;
    const mayWrite = part.mayAddOutput ?? 0;
    const lo = part.calls[0] * multiplier[0] * spread[0];
    const hi = part.calls[1] * multiplier[1] * spread[1];
    const knownTokens = known.read + known.write;
    tokens = [tokens[0] + per * lo + knownTokens * times[0], tokens[1] + (per + mayAdd + mayWrite) * hi + knownTokens * times[1]];

    if (!ref) continue;
    if (!prices.has(ref)) {
      const parsed = parseModelRef(ref);
      prices.set(ref, parsed ? await resolvePrice(parsed.provider, parsed.model, ctx.config, ctx.openrouter).catch(() => null) : null);
    }
    const price = prices.get(ref);
    if (!price) {
      unpriced.add(ref);
      continue;
    }
    if (!price.input && !price.output) free.add(ref);
    const one = costOf(price, rest);
    const most = costOf(price, { ...rest, input: rest.input + mayAdd, output: rest.output + mayWrite });
    const knownCost = costOf(price, { input: 0, output: 0, cacheRead: known.read, cacheWrite: known.write });
    cost = [cost[0] + one * lo + knownCost * times[0], cost[1] + most * hi + knownCost * times[1]];
  }
  return {
    tokens: [Math.round(tokens[0]), Math.round(tokens[1])],
    costUsd: unpriced.size ? null : cost,
    unpriced: [...unpriced],
    free: [...free],
    calibrated,
    models,
  };
}

/**
 * The test message sent when connecting a model (POST /api/setup/test): a short prompt, and a reply of a sentence or
 * two that may first use up to its whole budget thinking. `maxOutput` is the budget the request is given.
 */
export const TEST_MESSAGE = { input: 60, shortestReply: 30, maxOutput: 4096 } as const;

/** What one test message costs on a model that may not be saved yet (it is being connected). */
export async function estimateTestMessage(ctx: Pick<EstimateContext, "config" | "openrouter">, provider: string, model: string): Promise<Estimate> {
  const ref = `${provider}/${model}`;
  const tokens: [number, number] = [TEST_MESSAGE.input + TEST_MESSAGE.shortestReply, TEST_MESSAGE.input + TEST_MESSAGE.maxOutput];
  const price = await resolvePrice(provider, model, ctx.config, ctx.openrouter).catch(() => null);
  const isFree = !!price && !price.input && !price.output;
  const costUsd: [number, number] | null = price
    ? [
        costOf(price, { input: TEST_MESSAGE.input, output: TEST_MESSAGE.shortestReply, cacheRead: 0, cacheWrite: 0 }),
        costOf(price, { input: TEST_MESSAGE.input, output: TEST_MESSAGE.maxOutput, cacheRead: 0, cacheWrite: 0 }),
      ]
    : null;
  // The test speaks as the tutor (its prompt says so), and naming the model lets the hover say which one is meant.
  return { tokens, costUsd, unpriced: price ? [] : [ref], free: isFree ? [ref] : [], calibrated: false, models: { tutor: ref } };
}

/** A one-off action made of known jobs (a standing exam, a connection question, suggesting sources). */
export function estimateCalls(ctx: EstimateContext, parts: Part[]): Promise<Estimate> {
  return estimateParts(ctx, parts);
}

/**
 * Tokens of one PDF page sent to Claude: 1,500 to 3,000 of text and at most 1,568 for the page as a picture (Anthropic's
 * PDF support page, 2026-12-16). The middle of that range; an estimate's own spread covers the rest.
 */
export const PDF_PAGE_TOKENS = 3800;

/**
 * Gemini's: 560 a page for its picture, and the text in it isn't charged (Google's document processing page, 2026-12-16).
 * OpenAI publishes no figure for a page: it, and others through OpenRouter, are counted as Claude's.
 */
const PAGE_TOKENS: Record<string, number> = { google: 560, "openrouter/google": 560 };

/**
 * Building a roadmap once from a goal's own document (D133): the PDF itself, by its pages, or its text. The learner's
 * past roadmaps were planned from documents' text too, so their average stands for a call with the text in it; a call
 * with the PDF is counted as the prompt without a document, and the pages.
 */
export function estimatePlanFrom(ctx: EstimateContext, document: { pdfPages: number; provider: string } | { textChars: number }, sortsFields = false): Promise<Estimate> {
  const input =
    "pdfPages" in document
      ? { wholeInput: DEFAULT_PROFILES.plan.input + document.pdfPages * (PAGE_TOKENS[document.provider] ?? PDF_PAGE_TOKENS) }
      : { extraUntilCalibrated: Math.ceil(document.textChars / 4) };
  // A goal its words can't place is sorted into fields first, by one call (PO4).
  const sort: Part[] = sortsFields ? [{ purpose: "goal_fields", calls: [1, 1] }] : [];
  return estimateParts(ctx, [{ purpose: "plan", calls: PLAN_CALLS, ...input }, ...sort]);
}

/** Building (or rebuilding) a roadmap once. `materialChars`: text the planner is given to plan from (a research space's material). */
export function estimatePlan(ctx: EstimateContext, materialChars = 0): Promise<Estimate> {
  // About four characters a token; a path through material often needs one repair (the sections each concept names).
  return estimateParts(ctx, [{ purpose: "plan", calls: materialChars ? [1, 3] : PLAN_CALLS, ...(materialChars ? { extraInput: Math.ceil(materialChars / 4) } : {}) }]);
}

/** Building a roadmap once with a prompt of a known length (PX3): its input counted from that length. */
export function estimatePlanPrompt(ctx: EstimateContext, inputTokens: number): Promise<Estimate> {
  return estimateParts(ctx, [{ purpose: "plan", calls: PLAN_CALLS, wholeInput: inputTokens }]);
}

/** A build whose main calls are sent a prompt of a known length (PX4): `calls` of them, each with that input. */
export function estimatePromptCalls(ctx: EstimateContext, purpose: Exclude<Purpose, "test">, calls: [number, number], inputTokens: number): Promise<Estimate> {
  return estimateParts(ctx, [{ purpose, calls, wholeInput: inputTokens }]);
}

/**
 * What a lesson that draws figures (FE4) adds: its figures in the output, at the high end, and a look at each figure (D166), with the subject's recipe. The rule's text is in the writer's prompt, counted where its length is known; else `ruleTokens`.
 */
function withLessonFigures(parts: Part[], lookCalls: [number, number], ruleTokens: number): Part[] {
  const drawn = parts.map((part) => {
    if (part.purpose !== "lesson") return part;
    const extraUntilCalibrated = (part.extraUntilCalibrated ?? 0) + ruleTokens;
    return { ...part, mayAddOutput: LESSON_FIGURES_MOST * FIGURE_OUTPUT_TOKENS, ...(extraUntilCalibrated ? { extraUntilCalibrated } : {}) };
  });
  // Each look carries the subject's drawing guidance after the usual look (D166).
  return [...drawn, { purpose: "figure_look", calls: lookCalls, mayAddInput: LOOK_MAY_ADD_INPUT + SUBJECT_GUIDANCE_TOKENS, mayAddOutput: LOOK_MAY_ADD_OUTPUT }];
}

/**
 * A lesson built with a writer's prompt of a known length (PX3): a study session, as `estimateSession`, its lesson's
 * input counted from that length. `figures`: the lesson's subject draws figures (FE4).
 */
export function estimateSessionWithLesson(ctx: EstimateContext, lessonInputTokens: number, figures = false): Promise<Estimate> {
  const { calls, calibrated } = sessionCalls(ctx);
  const parts = Object.entries(calls).map(([purpose, c]) => {
    const part: Part = { purpose: purpose as Part["purpose"], calls: c!, ...(purpose === "tutor" ? { among: "lesson" as const } : {}) };
    if (purpose === "lesson") part.wholeInput = lessonInputTokens;
    return part;
  });
  return estimateParts(ctx, figures ? withLessonFigures(parts, [0, LESSON_FIGURE_LOOKS], 0) : parts, [1, 1], calibrated);
}

/**
 * Preparing and running study sessions. One session spans its fewest to most calls per job; over
 * many sessions those even out, so a run of sessions uses the expected (middle) count per job.
 */
export function estimateSession(
  ctx: EstimateContext,
  sessions: [number, number] = [1, 1],
  /** Tokens of the goal's course document that each lesson is given to read (D97). */ documentTokens = 0,
  /** The lessons' subject draws figures (FE4). */ figures = false,
): Promise<Estimate> {
  const { calls, calibrated } = sessionCalls(ctx);
  const many = sessions[1] > 1;
  const parts = Object.entries(calls).map(([purpose, c]) => {
    const mid = (c![0] + c![1]) / 2;
    return { purpose: purpose as Part["purpose"], calls: (many ? [mid, mid] : c!) as [number, number], ...(purpose === "tutor" ? { among: "lesson" as const } : {}), ...(purpose === "lesson" && documentTokens ? { extraUntilCalibrated: documentTokens } : {}) };
  });
  // A lesson has none to two looks (one a figure); over many sessions, the middle count, as for the other jobs.
  const lookCalls: [number, number] = many ? [LESSON_FIGURE_LOOKS / 2, LESSON_FIGURE_LOOKS / 2] : [0, LESSON_FIGURE_LOOKS];
  return estimateParts(ctx, figures ? withLessonFigures(parts, lookCalls, LESSON_FIGURE_RULE_TOKENS) : parts, sessions, calibrated);
}

/**
 * Sessions to finish a plan: its remaining hours over the length of a study time. A range,
 * since sessions run short or long and some concepts take extra passes.
 */
export function sessionsFor(remainingHours: number, sessionMinutes: number): [number, number] {
  const n = (remainingHours * 60) / Math.max(15, sessionMinutes);
  return [Math.max(0, Math.floor(n * 0.9)), Math.ceil(n * 1.25)];
}
