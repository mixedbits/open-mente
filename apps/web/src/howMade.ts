import { createContext, useContext } from "react";
import { formatTokens, formatUsd } from "./api.ts";
import type { BuildRecordView, ModelStep, RecordAnswer, RecordKind, RecordVersion } from "./api.ts";

// How what a model made was made (PX1, PX2): what its page and its line show.

/** What the line links to: a lesson (by its session), a roadmap draft (by its plan), a batch of problems… */
export interface MadeTarget {
  kind: RecordKind;
  id: string | number;
  /** What it is, as the page's title says it: "lesson", "draft", "problems"… */
  what: "lesson" | "draft" | "roadmap" | "problems" | "worksheet" | "checkpoint" | "check" | "additions" | "goals" | "resources" | "syllabus" | "question";
}

/** Opens the page of how something was made: given by the app. */
export const HowMadeContext = createContext<(target: MadeTarget) => void>(() => {});
export const useOpenHowMade = () => useContext(HowMadeContext);

/** The version the lesson or draft shown is: what its line says. Null when nothing was kept of how it was made. */
export function currentVersion(answer: RecordAnswer): RecordVersion | null {
  return answer.versions.find((v) => v.version === answer.current) ?? null;
}

/** "Dec 17". */
export function madeDate(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** The model's name without its provider: "claude-haiku-5-5". */
export function modelName(ref: string | null): string {
  if (!ref) return "a model";
  const slash = ref.indexOf("/");
  if (slash < 0) return ref;
  return ref.slice(slash + 1);
}

/** "Built fresh", "Same as last time", "Edited, from version 2", as the summary says how a version was made. */
export function howText(how: string, fromVersion: number | null | undefined): string {
  if (how === "fresh") return "Built fresh";
  if (how === "same") return "Same as last time";
  if (how === "edited" && fromVersion) return `Edited, from version ${fromVersion}`;
  if (how === "edited") return "Edited";
  return how;
}

/** The template a fresh build's instructions came from, when it was one changed in Settings (PX5): its first step that says. */
function changedTemplate(record: BuildRecordView): NonNullable<ModelStep["template"]> | null {
  for (const step of record.steps) {
    if (step.kind === "model" && step.template?.whose === "yours") return step.template;
  }
  return null;
}

/** How a version was made, with the instructions changed in Settings when they were used: "Built fresh, from your lesson prompt (changed Dec 17)". */
function howMadeText(record: BuildRecordView): string {
  const how = howText(record.how, record.fromVersion);
  const template = record.how === "fresh" ? changedTemplate(record) : null;
  if (!template) return how;
  const changed = template.changedAt ? ` (changed ${madeDate(template.changedAt)})` : "";
  return `${how}, from your ${template.name} prompt${changed}`;
}

/** The summary under the versions: "Built fresh · claude-haiku-5-5 · 3 calls · $0.04". */
export function summaryLine(record: BuildRecordView): string {
  const parts = [howMadeText(record), modelName(record.model), `${record.calls} ${record.calls === 1 ? "call" : "calls"}`];
  if (record.costUsd !== null) parts.push(formatUsd(record.costUsd));
  return parts.join(" · ");
}

/** A model step's tokens, in and out: "12.4k in · 3.1k out". */
export function tokensText(step: ModelStep): string {
  return `${formatTokens(step.tokens.input + step.tokens.cacheRead + step.tokens.cacheWrite)} in · ${formatTokens(step.tokens.output)} out`;
}

/** The main step: the first model call. */
export function mainStep(record: BuildRecordView): ModelStep | null {
  for (const step of record.steps) {
    if (step.kind === "model") return step;
  }
  return null;
}

/** The main step's prompt as plain text, for **Copy the prompt**. */
export function promptText(step: ModelStep): string {
  const request = step.messages.map((m) => m.text).join("\n\n");
  return `Instructions:\n${step.system}\n\nRequest:\n${request}\n`;
}

/** A piece of a prompt's text: the app's own words, or material it was sent fenced (a source, notes, a page). */
export type PromptPart = { kind: "text"; text: string } | { kind: "material"; label: string; text: string; words: number };

/** Where a fenced block of material starts, and the line that ends it. */
function fenceAt(line: string): { label: string; isEnd: (line: string) => boolean } | null {
  // "<<<source …" … "source>>>"
  const angled = /^<<<(\w+)(.*)$/.exec(line);
  if (angled) {
    const name = angled[1]!;
    return { label: `${name}${angled[2] ?? ""}`.trim(), isEnd: (l) => l.trim() === `${name}>>>` };
  }
  // "--- Title (kind) ---" … "--- end of Title ---"
  const dashed = /^--- (.+) ---$/.exec(line);
  if (dashed && !dashed[1]!.startsWith("end of ")) {
    const title = dashed[1]!;
    return { label: title, isEnd: (l) => /^--- end of .+ ---$/.test(l) && title.startsWith(l.slice("--- end of ".length, -" ---".length)) };
  }
  return null;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** A prompt's text with the material it was sent marked out, to be shown closed (D137: material as chips). */
export function splitMaterial(text: string): PromptPart[] {
  const lines = text.split("\n");
  const parts: PromptPart[] = [];
  let plain: string[] = [];
  const flushPlain = () => {
    if (plain.length) parts.push({ kind: "text", text: plain.join("\n") });
    plain = [];
  };
  let i = 0;
  while (i < lines.length) {
    const fence = fenceAt(lines[i]!);
    const end = fence ? lines.findIndex((l, k) => k > i && fence.isEnd(l)) : -1;
    if (!fence || end < 0) {
      plain.push(lines[i]!);
      i++;
      continue;
    }
    flushPlain();
    const block = lines.slice(i, end + 1).join("\n");
    parts.push({ kind: "material", label: fence.label, text: block, words: wordCount(lines.slice(i + 1, end).join(" ")) });
    i = end + 1;
  }
  flushPlain();
  return parts;
}

/** Text this long is shown cut, with **Show all N lines**. */
export const LONG_TEXT = 1500;
/** How many lines of a long text are shown before it is opened. */
const SHOWN_LINES = 12;

/** The link that opens a long text: "Show all 40 lines". */
export function showAllText(lines: number): string {
  if (lines === 1) return "Show all of it";
  return `Show all ${lines.toLocaleString("en-US")} lines`;
}

/** The start of a long text, as it is shown before it is opened; null when it is short enough to show whole. */
export function shortened(text: string): { shown: string; lines: number } | null {
  if (text.length <= LONG_TEXT) return null;
  const lines = text.split("\n");
  let shown = lines.slice(0, SHOWN_LINES).join("\n");
  if (shown.length > LONG_TEXT) shown = shown.slice(0, LONG_TEXT);
  return { shown: `${shown}…`, lines: lines.length };
}
