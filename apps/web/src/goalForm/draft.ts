import { ALL_GRADES, type GoalInput, type GoalKind, type Grade } from "../api.ts";
import type { ChosenPdf } from "../pdfChoice.ts";
import { KINDS, STARTS, TARGETS } from "./options.ts";

/** What has been typed in the new-goal form, kept per learner so leaving the page (or the app) doesn't lose it. */
export interface GoalDraft {
  kind: GoalKind;
  statement: string;
  why: string;
  deadline: string;
  hours: number;
  start: GoalInput["selfEstimate"];
  startNote: string;
  target: GoalInput["targetLevel"];
  targetNote: string;
  grade: Grade | "";
  gradeTouched: boolean;
  mode: GoalInput["mode"];
  noOutsideHelp: boolean;
  sourceText: string;
  /** A PDF was chosen. The file itself is kept only in memory (`keptPdf`): after the app closes it is gone. */
  hadPdf: boolean;
  /** The names of the files chosen with a CSV course (SC2c). The files are kept only in memory (`keptCsvFiles`). */
  csvFiles?: string[];
}

/** The part of `localStorage` a draft uses (a stand-in in tests). */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Bumped when the draft's shape changes: an older draft is then ignored. */
const VERSION = 1;

function draftKey(learnerId: string): string {
  return `openmente.goalDraft.${learnerId}`;
}

/** The form as it opens with nothing typed. */
export function blankDraft(weeklyHours: number): GoalDraft {
  return {
    kind: "competence",
    statement: "",
    why: "",
    deadline: "",
    hours: Math.max(0.5, Math.round(weeklyHours * 2) / 2) || 3,
    start: null,
    startNote: "",
    target: "working",
    targetNote: "",
    grade: "",
    gradeTouched: false,
    mode: "relaxed",
    noOutsideHelp: false,
    sourceText: "",
    hadPdf: false,
  };
}

/** Nothing typed or chosen: no draft worth keeping. */
export function isBlank(draft: GoalDraft, blank: GoalDraft): boolean {
  const keys = Object.keys(blank) as (keyof GoalDraft)[];
  return keys.every((k) => draft[k] === blank[k]);
}

function isOneOf(value: unknown, choices: readonly unknown[]): boolean {
  return choices.includes(value);
}

/** A stored value with every field a draft has, each of the right kind. */
function isDraft(value: unknown): value is GoalDraft {
  if (typeof value !== "object" || value === null) return false;
  const d = value as Record<string, unknown>;
  const texts = ["statement", "why", "deadline", "startNote", "targetNote", "sourceText"];
  if (!texts.every((k) => typeof d[k] === "string")) return false;
  const flags = ["gradeTouched", "noOutsideHelp", "hadPdf"];
  if (!flags.every((k) => typeof d[k] === "boolean")) return false;
  if (typeof d.hours !== "number" || !Number.isFinite(d.hours)) return false;
  if (d.csvFiles !== undefined && !(Array.isArray(d.csvFiles) && d.csvFiles.every((n) => typeof n === "string"))) return false;
  if (!isOneOf(d.kind, KINDS.map((k) => k.value))) return false;
  if (!isOneOf(d.start, STARTS.map((s) => s.value))) return false;
  if (!isOneOf(d.target, TARGETS.map((t) => t.value))) return false;
  if (!isOneOf(d.grade, ["", ...ALL_GRADES])) return false;
  return isOneOf(d.mode, ["relaxed", "strict"]);
}

/** The learner's draft, or null when there is none, or it is from an older version or can't be read. */
export function readDraft(storage: DraftStorage | null, learnerId: string): GoalDraft | null {
  const stored = storage?.getItem(draftKey(learnerId));
  if (!stored) return null;
  try {
    const parsed = JSON.parse(stored) as { version?: unknown; draft?: unknown };
    if (parsed.version !== VERSION) return null;
    if (!isDraft(parsed.draft)) return null;
    return parsed.draft;
  } catch {
    return null;
  }
}

export function writeDraft(storage: DraftStorage | null, learnerId: string, draft: GoalDraft): void {
  try {
    storage?.setItem(draftKey(learnerId), JSON.stringify({ version: VERSION, draft }));
  } catch {
    // Storage full or turned off: the form still works, without a draft.
  }
}

export function clearDraft(storage: DraftStorage | null, learnerId: string): void {
  storage?.removeItem(draftKey(learnerId));
  pdfs.delete(learnerId);
  csvFileSets.delete(learnerId);
}

/** The PDF chosen in each learner's draft, for as long as the app is open: a file can't be stored as text. */
const pdfs = new Map<string, ChosenPdf>();

export function keptPdf(learnerId: string): ChosenPdf | null {
  return pdfs.get(learnerId) ?? null;
}

export function keepPdf(learnerId: string, pdf: ChosenPdf | null): void {
  if (pdf) pdfs.set(learnerId, pdf);
  else pdfs.delete(learnerId);
}

/** The files chosen with a CSV course in each learner's draft, for as long as the app is open (SC2c), as the PDF is. */
const csvFileSets = new Map<string, File[]>();

export function keptCsvFiles(learnerId: string): File[] {
  return csvFileSets.get(learnerId) ?? [];
}

export function keepCsvFiles(learnerId: string, files: File[]): void {
  if (files.length) csvFileSets.set(learnerId, files);
  else csvFileSets.delete(learnerId);
}

/** The browser's `localStorage`, or null where there is none (or it is turned off). */
export function browserStorage(): DraftStorage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}
