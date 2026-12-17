import { AsyncLocalStorage } from "node:async_hooks";
import type { Context } from "@openclaw/ai";
import { currentUsageScope } from "../usage/scope.ts";
import { messageText } from "./output.ts";

/** The tokens a model call used, as the usage ledger counts them. */
export interface StepTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** One model call of a build (PX1): what it was sent, what it wrote, and what it used. */
export interface ModelStep {
  kind: "model";
  /** What the call was for, in words ("Write the lesson"). */
  label: string;
  /** The usage ledger's purpose ("lesson", "checks"…), when it was said. */
  purpose: string | null;
  /** The model, as provider/model. */
  model: string;
  /** Its instructions: the system prompt. */
  system: string;
  /** Its request: each message, an image as "[image]". */
  messages: { role: string; text: string }[];
  /** What it wrote. */
  reply: string;
  tokens: StepTokens;
  status: "ok" | "error" | "cancelled";
  /** The PDF sent with it (PX3), by its name and pages; left out when none was. */
  pdf?: { name: string; pages: number };
  /** The first call of a main step (PX4): the prompt that is chosen when it is built again. */
  main?: true;
  /** The concept a main step wrote for (PX4): a worksheet's or a check's, one main step for each of its concepts. */
  concept?: string;
}

/** One check by code (PX1): what it checked and what it found. */
export interface CodeStep {
  kind: "code";
  label: string;
  found: string;
}

export type BuildStep = ModelStep | CodeStep;

/** What a model call's purpose is called on a step. */
const LABELS: Record<string, string> = {
  lesson: "Write the lesson",
  checks: "Write more check questions",
  answer_check: "Check the answer keys",
  plan: "Write the roadmap",
  practice: "Write the problems",
  grade: "Check the answers",
  sources: "Suggest resources",
  goals: "Recommend goals",
};

const named = new AsyncLocalStorage<string>();

/**
 * What the model calls inside are called on a step, where their purpose doesn't say it ("Propose the additions" for a
 * call whose purpose is "plan"). Calls inside a nested one are called by it.
 */
export function withStepLabel<T>(label: string, fn: () => Promise<T>): Promise<T> {
  return named.run(label, fn);
}

function labelFor(purpose: string | null): string {
  const label = named.getStore();
  if (label) return label;
  if (purpose && LABELS[purpose]) return LABELS[purpose];
  return purpose ?? "Model call";
}

const storage = new AsyncLocalStorage<BuildStep[]>();

/** A main step being run: its first call is marked as it. */
interface MainScope {
  concept: string | null;
  taken: boolean;
}

const mainScope = new AsyncLocalStorage<MainScope>();

/**
 * Run a build's main step (PX4): the first model call inside is marked as its prompt (a second try, a repair or the
 * next model of a chain after it isn't). `concept`: the concept it writes for, where a build has one main step for
 * each (a worksheet, a check).
 */
export function withMainStep<T>(concept: string | null, fn: () => Promise<T>): Promise<T> {
  return mainScope.run({ concept, taken: false }, fn);
}

/** Marks for a call as it is recorded: the main step's first, once. */
function mainMarks(): Pick<ModelStep, "main" | "concept"> {
  const scope = mainScope.getStore();
  if (!scope || scope.taken) return {};
  scope.taken = true;
  if (scope.concept === null) return { main: true };
  return { main: true, concept: scope.concept };
}

/**
 * Run a build with every step inside it written down (PX1): each model call (`streamText` adds them) and each check
 * by code (`recordCodeStep`). The steps are given back with what the build made, for the caller to keep with it once
 * it is saved; a build that throws keeps nothing.
 */
export async function withBuildRecord<T>(fn: () => Promise<T>): Promise<{ value: T; steps: BuildStep[] }> {
  const steps: BuildStep[] = [];
  const value = await storage.run(steps, fn);
  return { value, steps };
}

/** What `streamText` knows of a call when it ends. */
export interface FinishedCall {
  model: string;
  context: Context;
  reply: string;
  tokens: StepTokens;
  status: "ok" | "error" | "cancelled";
  /** The PDF sent with it, if one was. */
  pdf?: { name: string; pages: number } | undefined;
}

/** A model call ends: written into the build being recorded, if any. Never throws: the record can't break a build. */
export function recordModelStep(call: FinishedCall): void {
  const steps = storage.getStore();
  if (!steps) return;
  try {
    const purpose = currentUsageScope().purpose ?? null;
    const messages = call.context.messages.map((m) => ({ role: m.role, text: messageText(m.content) }));
    steps.push({
      kind: "model",
      label: labelFor(purpose),
      purpose,
      model: call.model,
      system: call.context.systemPrompt ?? "",
      messages,
      reply: call.reply,
      tokens: call.tokens,
      status: call.status,
      ...(call.pdf ? { pdf: call.pdf } : {}),
      ...mainMarks(),
    });
  } catch (err) {
    console.error(`[records] couldn't record a model call: ${(err as Error).message}`);
  }
}

/** The model that wrote a build's main step: its first call that answered. Null when none did. */
export function mainModel(steps: readonly BuildStep[]): string | null {
  for (const step of steps) {
    if (step.kind === "model" && step.status === "ok") return step.model;
  }
  return null;
}

/** A check by code in the build being recorded, if any: what it checked, and what it found. */
export function recordCodeStep(label: string, found: string): void {
  storage.getStore()?.push({ kind: "code", label, found });
}
