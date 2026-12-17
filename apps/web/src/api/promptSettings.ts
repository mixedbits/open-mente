import { call, sendAs } from "./http.ts";

// ---------- Settings → Prompts (PX5) ----------

/**
 * A kind's instructions as a template: fixed text, and slots where the app puts the parts it writes for each build.
 * `form`: the part that tells the model the form to answer in, which the app reads. `locked`: the app's, kept as it is
 * (a lesson's parts for its check questions).
 */
export type TemplatePiece = { text: string; form?: true; locked?: true } | { slot: string; form?: true; locked?: true };

/** A kind as Settings lists it: the app's instructions, and the ones changed here, if any. */
export interface PromptKindView {
  id: string;
  group: string;
  name: string;
  /** What its prompt is called in a sentence: "the app's lesson prompt". */
  noun: string;
  description: string;
  /** Checks and exams: always made from the app's prompt. */
  readOnly: boolean;
  slots: { name: string; description: string }[];
  app: TemplatePiece[];
  /** Checks: each subject's app instructions. */
  variants?: { label: string; app: TemplatePiece[] }[];
  yours: {
    pieces: TemplatePiece[];
    changedAt: string;
    /** The app's instructions changed since these were (an update). */
    updated: boolean;
    /** The app's instructions as they were when these were changed. */
    base: TemplatePiece[];
  } | null;
}

export interface PromptSettings {
  kinds: PromptKindView[];
  /** What is said of worksheets, which use the practice prompts. */
  worksheets: string;
  /** What is said of checks. */
  checks: string;
}

export const getPromptSettings = () => call<PromptSettings>("/api/prompt-settings");

/**
 * **Save as yours**: used for every later fresh build of the kind, for every learner. `changedAt`: as the editor
 * opened it (null: the app's); refused (409) when it was changed elsewhere since.
 */
export const savePromptTemplate = (kind: string, pieces: TemplatePiece[], changedAt: string | null) => sendAs<PromptKindView>("PUT", `/api/prompt-settings/${kind}`, { pieces, changedAt });

/** **Put the app's back**, refused (409) when it was changed elsewhere since the editor opened it. */
export const putBackPromptTemplate = (kind: string, changedAt: string | null) => sendAs<PromptKindView>("DELETE", `/api/prompt-settings/${kind}`, { changedAt });
