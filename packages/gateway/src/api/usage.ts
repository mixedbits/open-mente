import { readerIsKnown } from "../goal/pdf.ts";
import { planningChars } from "../space/space.ts";
import { lessonDocumentTokens } from "../goal/document.ts";
import { courseDocumentTokens } from "../course/documents.ts";
import { subjectFit } from "../session/subject-fit.ts";
import { estimateGoalPlan, goalPdfChoice, pdfChoice } from "../goal/plan-estimate.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { chainFor } from "../models/runtime.ts";
import { ConfigSchema, loadConfig, openmenteHome, ROLES, updateConfig, type Config } from "../config.ts";
import { parseModelRef } from "../models/refs.ts";
import type { Goal, Store } from "../state/store.ts";
import { PREPARE_WINDOWS } from "../config.ts";
import { budgetStatus } from "../usage/budget.ts";
import { estimatePlan, estimateSession, estimateTestMessage, sessionsFor, type Estimate } from "../usage/estimate.ts";
import { usageTotals, type UsageLedger } from "../usage/ledger.ts";
import { BUILTIN_PRICES_AS_OF, resolvePrice, type OpenRouterPrices } from "../usage/prices.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { estimateActions, quickEstimate } from "../usage/features.ts";
import { secondOpinionConfig } from "./practice.ts";
import { RANGES, rangeBounds } from "../usage/ranges.ts";
import { atLeastProficient } from "../state/mastery.ts";

export { rangeBounds } from "../usage/ranges.ts";

export interface UsageDeps {
  store?: Store;
  home?: string;
  ledger?: UsageLedger;
  openrouterPrices?: OpenRouterPrices;
  now?: () => Date;
}

const PriceBody = z.strictObject({
  ref: z.string().refine((r) => parseModelRef(r) !== null, 'expected "provider/model"'),
  /** null removes the override and goes back to the built-in / live price. */
  price: z
    .strictObject({
      input: z.number().min(0).max(10_000),
      output: z.number().min(0).max(10_000),
      cacheRead: z.number().min(0).max(10_000).optional(),
      cacheWrite: z.number().min(0).max(10_000).optional(),
    })
    .nullable(),
});

const SettingsBody = z.strictObject({
  /** null removes the budget. */
  monthlyBudgetUsd: z.number().min(0).max(100_000).nullable().optional(),
  prepareAhead: z.boolean().optional(),
  prepareWindow: z.enum(PREPARE_WINDOWS).optional(),
});

const ModelRef = z.string().refine((r) => parseModelRef(r) !== null, 'expected "provider/model"');
/** Preview estimates for model choices not saved yet (Settings → Models). */
const EstimateBody = z.strictObject({
  roles: z.partialRecord(z.enum(ROLES), ModelRef.nullable()).optional(),
});

/** Average study-time length of the goal's learner; an hour when there are none. */
function sessionMinutes(store: Store, goalId: string): number {
  const slots = store.learnerOf(goalId).slots;
  return slots.length ? slots.reduce((s, x) => s + x.minutes, 0) / slots.length : 60;
}

/**
 * Hours left in a goal's current roadmap (draft or approved): its total hours (study, practice and
 * reviews) scaled by the share of concept hours not yet proficient.
 */
function remainingHours(store: Store, goal: Goal): { hours: number; planStatus: "draft" | "approved" } | null {
  const plan = store.currentPlan(goal.id);
  if (!plan || plan.status === "discarded") return null;
  const total = plan.plan.timeFit.totalHours;
  if (plan.status === "draft") return { hours: total, planStatus: "draft" };
  // A topic with its own roadmap counts with that roadmap's hours and progress, at any depth (H4).
  const study = (goalId: string, depth = 0): { all: number; left: number } => {
    let all = 0;
    let left = 0;
    // (Not concepts studied in another goal, D93: their lessons, and their cost, are that goal's.)
    // (Nor topics covered by a goal of its own, D96: the same.)
    for (const c of store.concepts(goalId).filter((x) => !x.optional && !x.sameAs && !x.subgoal?.shared)) {
      if (c.subgoal?.planned && depth < 6) {
        const sub = study(store.getGoal(c.subgoal.slug).id, depth + 1);
        all += sub.all;
        left += sub.left;
        continue;
      }
      const h = c.estHours ?? 1;
      all += h;
      if (!atLeastProficient(c.status)) left += h;
    }
    return { all, left };
  };
  const { all, left } = study(goal.id);
  return { hours: all > 0 ? (total * left) / all : 0, planStatus: "approved" };
}

/** What the usage routes work with: resolved once by `handleUsage`. */
interface UsageContext {
  deps: UsageDeps;
  store: Store;
  ledger: UsageLedger;
  home: string;
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  /** The goal in the address, for the routes under `/api/goals/:id`. */
  goalSlug: string | undefined;
}

const ROUTES: Record<string, (ctx: UsageContext) => void | Promise<void>> = {
  "GET /api/goals/:id/usage": sendGoalUsage,
  "GET /api/usage/actions": sendActionEstimates,
  "GET /api/goals/:id/estimate": sendGoalEstimate,
  "POST /api/usage/estimate": previewEstimate,
  "POST /api/usage/pdf-choice": sendPdfChoice,
  "POST /api/usage/test-estimate": sendTestEstimate,
  "GET /api/usage/budget": sendBudget,
  "PUT /api/usage/settings": saveSettings,
  "GET /api/usage": sendUsage,
  "GET /api/usage/prices": sendPrices,
  "PUT /api/usage/prices": savePrice,
};

/** Handles `/api/usage*`, `/api/goals/:id/usage` and `/api/goals/:id/estimate`. */
export async function handleUsage(deps: UsageDeps, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const path = url.pathname;
  const goalRoute = /^\/api\/goals\/([A-Za-z0-9-]+)\/(usage|estimate)$/.exec(path);
  if (!path.startsWith("/api/usage") && !goalRoute) return false;
  const { store, ledger } = deps;
  if (!store || !ledger) throw new HttpError(503, "state_unavailable", "Usage tracking isn't available.");
  const ctx: UsageContext = { deps, store, ledger, home: deps.home ?? openmenteHome(), req, res, url, goalSlug: goalRoute?.[1] };
  const method = req.method ?? "GET";
  const route = `${method} ${goalRoute ? `/api/goals/:id/${goalRoute[2]}` : path}`;
  if (!Object.hasOwn(ROUTES, route)) throw new HttpError(404, "not_found", "Not found.");
  await ROUTES[route]!(ctx);
  return true;
}

/** The goal in the address. */
function goalOf({ store, goalSlug }: UsageContext): Goal {
  try {
    return store.getGoal(goalSlug!); // the UI addresses goals by slug; calls are recorded by id
  } catch {
    throw new HttpError(404, "not_found", "Goal not found.");
  }
}

/** What an estimate is worked out from, with these model settings. */
function estimateContext({ deps, store }: UsageContext, config: Config, goalId?: string) {
  return { db: store.db, config, ...(goalId ? { goalId } : {}), openrouter: deps.openrouterPrices };
}

function now(deps: UsageDeps): Date {
  return deps.now?.() ?? new Date();
}

/** GET /api/goals/:id/usage — what the goal has used so far. */
function sendGoalUsage(ctx: UsageContext): void {
  sendJson(ctx.res, 200, { totals: usageTotals(ctx.store.db, { goalId: goalOf(ctx).id }) });
}

/**
 * GET /api/usage/actions — what each kind of action costs with the configured models: tutor replies, grading,
 * second opinions, teach-back, finishing a session… shown next to every button that calls a model.
 */
async function sendActionEstimates(ctx: UsageContext): Promise<void> {
  const config = await loadConfig(ctx.home);
  if (!config.models.primary) {
    sendJson(ctx.res, 200, { actions: null });
    return;
  }
  const c = estimateContext(ctx, config);
  const second = secondOpinionConfig(config, chainFor(config, "grader")[0] ?? null).config;
  const actions = await quickEstimate(async () => {
    const [act, session, plan] = await Promise.all([estimateActions(c, second), estimateSession(c), estimatePlan(c)]);
    return { ...act, session, plan };
  });
  sendJson(ctx.res, 200, { actions });
}

/** Whether the goal's next lesson draws figures (FE4): its first concept not yet learned is in a subject where a figure teaches. */
function nextLessonDraws(store: Store, goal: Goal): boolean {
  const next = store.concepts(goal.id).find((c) => !atLeastProficient(c.status) && !c.sameAs && !c.subgoal);
  return !!next && subjectFit(goal, next).figureSubjects.length > 0;
}

/** GET /api/goals/:id/estimate — what the next actions on a goal will likely cost, and what finishing its roadmap will (DESIGN §13.3). */
async function sendGoalEstimate(ctx: UsageContext): Promise<void> {
  const { store, home, res } = ctx;
  const g = goalOf(ctx);
  const config = await loadConfig(home);
  const left = remainingHours(store, g);
  const sessions = left ? sessionsFor(left.hours, sessionMinutes(store, g.id)) : null;
  // A goal with a course document (D97): each lesson also reads the pages about its concept, counted by their length.
  // So does one with a course's PDFs (SC2b): each lesson reads its row's pages.
  const docTokens = lessonDocumentTokens(store, g.id) + courseDocumentTokens(store, g.id);
  const figures = nextLessonDraws(store, g);
  let roadmap: (Estimate & { sessions: [number, number]; hours: number; planStatus: string }) | null = null;
  if (left && sessions) {
    const estimate = await estimateSession(estimateContext(ctx, config, g.id), sessions, docTokens, figures);
    roadmap = { ...estimate, sessions, hours: left.hours, planStatus: left.planStatus };
  }
  sendJson(res, 200, {
    plan: await estimateGoalPlan(store, estimateContext(ctx, config, g.id), g),
    // Going further with an approved roadmap plans from the roadmap, and a research space's material: never from the PDF (D133).
    extend: await estimatePlan(estimateContext(ctx, config, g.id), g.space ? planningChars(store, g) : 0),
    pdf: await goalPdfChoice(store, estimateContext(ctx, config, g.id), g),
    session: await estimateSession(estimateContext(ctx, config, g.id), [1, 1], docTokens, figures),
    roadmap,
    spent: usageTotals(store.db, { goalId: g.id }),
  });
}

/** POST /api/usage/estimate — preview estimates for model choices not saved yet (Settings → Models). */
async function previewEstimate(ctx: UsageContext): Promise<void> {
  const body = EstimateBody.parse(await readJsonBody(ctx.req));
  const saved = await loadConfig(ctx.home);
  const roles = { ...saved.models.roles };
  for (const [role, ref] of Object.entries(body.roles ?? {})) {
    if (ref) roles[role as keyof typeof roles] = ref;
    else delete roles[role as keyof typeof roles];
  }
  const config = ConfigSchema.parse({ ...saved, models: { ...saved.models, roles } });
  const estimates = estimateContext(ctx, config);
  sendJson(ctx.res, 200, { plan: await estimatePlan(estimates), session: await estimateSession(estimates) });
}

const PdfChoiceBody = z.strictObject({ pages: z.number().int().min(1).max(100_000), encrypted: z.boolean(), textChars: z.number().int().min(0).max(60_000) });

/** POST /api/usage/pdf-choice — for a PDF chosen but not kept yet: whether it can be sent to the planner's model, and what that and its text cost. */
async function sendPdfChoice(ctx: UsageContext): Promise<void> {
  const body = PdfChoiceBody.parse(await readJsonBody(ctx.req));
  const config = await loadConfig(ctx.home);
  const readers = estimateContext(ctx, config);
  // `known`: false when it couldn't be found out whether the model reads PDFs, so the form asks again.
  sendJson(ctx.res, 200, { choice: await pdfChoice(readers, body, body.textChars), known: await readerIsKnown(readers) });
}

const TestEstimateBody = z.strictObject({ provider: z.string().min(1).max(100), model: z.string().min(1).max(200) });

/** POST /api/usage/test-estimate — what the test message costs on a model being connected, and what learning with it does: a roadmap, and a study session. */
async function sendTestEstimate(ctx: UsageContext): Promise<void> {
  const body = TestEstimateBody.parse(await readJsonBody(ctx.req));
  const config = await loadConfig(ctx.home);
  const estimate = await quickEstimate(() => estimateTestMessage({ config, openrouter: ctx.deps.openrouterPrices }, body.provider, body.model));
  // Jobs given to other models in Settings stay theirs when the main one is changed.
  const withIt = estimateContext(ctx, { ...config, models: { ...config.models, primary: `${body.provider}/${body.model}`, fallbacks: [] } });
  const [roadmap, session] = await Promise.all([quickEstimate(() => estimatePlan(withIt)), quickEstimate(() => estimateSession(withIt))]);
  sendJson(ctx.res, 200, { estimate, roadmap, session });
}

/** GET /api/usage/budget — this month's spending against the budget. */
async function sendBudget({ deps, store, home, res }: UsageContext): Promise<void> {
  const config = await loadConfig(home);
  sendJson(res, 200, budgetStatus(store.db, config, store.budgetTimezone(), now(deps)));
}

/** PUT /api/usage/settings — the monthly budget, and whether lessons are prepared ahead. */
async function saveSettings({ deps, store, home, req, res }: UsageContext): Promise<void> {
  const body = SettingsBody.parse(await readJsonBody(req));
  const saved = await updateConfig((config) => {
    const usage = { ...config.usage };
    if (body.monthlyBudgetUsd === null) delete usage.monthlyBudgetUsd;
    else if (body.monthlyBudgetUsd !== undefined) usage.monthlyBudgetUsd = body.monthlyBudgetUsd;
    if (body.prepareWindow !== undefined) {
      usage.prepareWindow = body.prepareWindow;
      delete usage.prepareAhead;
    } else if (body.prepareAhead !== undefined) {
      usage.prepareAhead = body.prepareAhead;
      delete usage.prepareWindow;
    }
    return { ...config, usage };
  }, home);
  sendJson(res, 200, budgetStatus(store.db, saved, store.budgetTimezone(), now(deps)));
}

/** GET /api/usage — what was used over a range of days, with the latest calls. */
function sendUsage({ deps, store, ledger, res, url }: UsageContext): void {
  const range = z.enum(RANGES).catch("month").parse(url.searchParams.get("range") ?? "month");
  const tz = store.getProfile()?.timezone ?? "UTC";
  const { from, to } = rangeBounds(range, now(deps), tz);
  sendJson(res, 200, { range, timeZone: tz, ...ledger.summary(from, to, tz), recent: ledger.calls({ from, to }, 25) });
}

/** GET /api/usage/prices — the price of every model that is configured, was used, or has a price of the learner's own. */
async function sendPrices({ deps, ledger, home, res }: UsageContext): Promise<void> {
  const config = await loadConfig(home);
  const configured = [config.models.primary, ...config.models.fallbacks, ...ROLES.map((r) => config.models.roles[r])].filter((r): r is string => !!r);
  const refs = [...new Set([...chainFor(config), ...configured, ...ledger.usedModels(), ...Object.keys(config.usage.prices)])];
  const models = await Promise.all(
    refs.map(async (ref) => {
      const parsed = parseModelRef(ref)!;
      const price = await resolvePrice(parsed.provider, parsed.model, config, deps.openrouterPrices).catch(() => null);
      return { ref, inUse: configured.includes(ref), price };
    }),
  );
  sendJson(res, 200, { builtinAsOf: BUILTIN_PRICES_AS_OF, currency: "USD", unit: "per million tokens", models });
}

/** PUT /api/usage/prices — the learner's own price for a model, or none again. */
async function savePrice({ home, req, res }: UsageContext): Promise<void> {
  const body = PriceBody.parse(await readJsonBody(req));
  await updateConfig((config) => {
    const prices = { ...config.usage.prices };
    if (body.price) prices[body.ref] = body.price;
    else delete prices[body.ref];
    return { ...config, usage: { ...config.usage, prices } };
  }, home);
  sendJson(res, 200, { ok: true });
}
