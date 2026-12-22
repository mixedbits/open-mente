import type { IncomingMessage, ServerResponse } from "node:http";
import { loadConfig, openmenteHome, type Config } from "../config.ts";
import type { CodeStep, ModelStep, StepTokens } from "../models/build-record.ts";
import { PLUGIN_STEPS } from "../plugins/model-tools.ts";
import { gradedWorkOpen } from "../plugins/taking-part.ts";
import { parseModelRef } from "../models/refs.ts";
import { RECORD_KINDS, recordOf, versionOf, versionsOf, type BuildRecord, type RecordKind, type RecordVersion } from "../state/build-records.ts";
import type { Store } from "../state/store.ts";
import { costOf, resolvePrice, type OpenRouterPrices } from "../usage/prices.ts";
import { HttpError, sendJson } from "./http.ts";

export interface RecordsDeps {
  store?: Store;
  home?: string;
  openrouterPrices?: OpenRouterPrices;
}

/** A model step as the page shows it: its reply left out, its cost worked out. */
export type ModelStepView = Omit<ModelStep, "reply"> & { costUsd: number | null };

/** One version with its steps, as the page shows it. */
export interface RecordView extends RecordVersion {
  /** Model calls in it. */
  calls: number;
  tokens: StepTokens;
  /** What its calls cost at today's prices; null when a model's price isn't known. */
  costUsd: number | null;
  steps: (ModelStepView | CodeStep)[];
}

/** What a model call cost, at today's price for its model; null when the price isn't known. */
async function costOfStep(step: ModelStep, config: Config, openrouter: OpenRouterPrices | undefined): Promise<number | null> {
  const ref = parseModelRef(step.model);
  if (!ref) return null;
  const price = await resolvePrice(ref.provider, ref.model, config, openrouter).catch(() => null);
  if (!price) return null;
  return costOf(price, step.tokens);
}

async function stepView(step: ModelStep | CodeStep, config: Config, openrouter: OpenRouterPrices | undefined): Promise<ModelStepView | CodeStep> {
  if (step.kind === "code") return step;
  const { reply: _reply, ...shown } = step;
  return { ...shown, costUsd: await costOfStep(step, config, openrouter) };
}

function addTokens(total: StepTokens, more: StepTokens): StepTokens {
  return { input: total.input + more.input, output: total.output + more.output, cacheRead: total.cacheRead + more.cacheRead, cacheWrite: total.cacheWrite + more.cacheWrite };
}

async function recordView(record: BuildRecord, config: Config, openrouter: OpenRouterPrices | undefined): Promise<RecordView> {
  const steps = await Promise.all(record.steps.map((s) => stepView(s, config, openrouter)));
  let tokens: StepTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let costUsd: number | null = 0;
  let calls = 0;
  for (const step of steps) {
    if (step.kind === "code") continue;
    calls++;
    tokens = addTokens(tokens, step.tokens);
    if (step.costUsd === null) costUsd = null;
    else if (costUsd !== null) costUsd += step.costUsd;
  }
  return { id: record.id, version: record.version, createdAt: record.createdAt, model: record.model, how: record.how, fromVersion: record.fromVersion, calls, tokens, costUsd, steps };
}

/** A step in which a plugin's code said something. */
const byPlugin = (step: BuildRecord["steps"][number]): boolean => step.kind === "code" && (Object.values(PLUGIN_STEPS) as string[]).includes(step.label);

/** Kinds whose records are asked for by their goal (its id or its name in the address): the latest one is shown. */
const BY_GOAL = new Set<RecordKind>(["space_goals"]);

function isRecordKind(kind: string): kind is RecordKind {
  return (RECORD_KINDS as readonly string[]).includes(kind);
}

/** The record the address names, by what it is about; for a space's goals, by the goal. */
function recordFor(store: Store, kind: RecordKind, id: string): BuildRecord | null {
  if (!BY_GOAL.has(kind)) return recordOf(store.db, kind, id);
  const goal = store.db.get<{ id: string }>("SELECT id FROM goals WHERE id = ? OR slug = ?", id, id);
  if (!goal) return null;
  return recordOf(store.db, kind, goal.id);
}

/**
 * `GET /api/records/:kind/:id` (PX1, PX2): how something a model made was made. By kind: a lesson by its session, a
 * roadmap draft by its plan, a batch of practice problems or of suggested resources (`suggestions`) by its record, a worksheet, a check (`checkpoint`), a raised
 * target's additions (`extension`), a syllabus by its subject and a connection question by their own ids, a space's
 * recommended goals (`space_goals`) by their goal. The versions kept of it
 * (newest first), which of them this one is (`current`), and one version with its steps: `?version=N`, or this one.
 * `?steps=0`: the versions only. Nothing kept (made before records were): no versions. Only the learner shown's
 * records are read (and a syllabus's, which is every learner's). No model is called.
 */
export async function handleRecords(deps: RecordsDeps, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const m = /^\/api\/records\/([a-z_]+)\/([A-Za-z0-9-]+)$/.exec(url.pathname);
  if (!m || req.method !== "GET" || !isRecordKind(m[1]!)) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Records aren't available.");
  const record = recordFor(store, m[1], m[2]!);
  if (!record) return void sendJson(res, 200, { versions: [], current: null, record: null }), true;
  const versions = versionsOf(store.db, record);
  if (url.searchParams.get("steps") === "0") return void sendJson(res, 200, { versions, current: record.version, record: null }), true;
  let shown = record;
  const asked = url.searchParams.get("version");
  if (asked) {
    const other = versionOf(store.db, record, Number(asked));
    if (!other) throw new HttpError(404, "not_found", "That version isn't kept.");
    shown = other;
  }
  // What a plugin's code found may answer a question still open: it is shown again when the question is done with.
  const learnerId = shown.goalId ? store.getGoal(shown.goalId).learnerId : store.currentLearner()?.id;
  if (learnerId && shown.steps.some(byPlugin) && gradedWorkOpen(store, learnerId)) shown = { ...shown, steps: shown.steps.filter((step) => !byPlugin(step)) };
  const config = await loadConfig(deps.home ?? openmenteHome());
  sendJson(res, 200, { versions, current: record.version, record: await recordView(shown, config, deps.openrouterPrices) });
  return true;
}
