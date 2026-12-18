import { call } from "./http.ts";

// ---------- how what a model made was made (PX1, PX2) ----------

/**
 * What a record is about, and what names it in the address: a lesson by its session, a roadmap draft by its plan, a
 * batch of practice problems or of suggested resources by its record, a worksheet, a check, a raised target's additions
 * (`extension`), a syllabus by its subject and a connection question by their own ids, a space's recommended goals by
 * their goal.
 */
export type RecordKind = "lesson" | "plan" | "practice" | "worksheet" | "checkpoint" | "extension" | "space_goals" | "suggestions" | "syllabus" | "connection";

export interface RecordVersion {
  id: number;
  version: number;
  createdAt: string;
  /** The model that wrote the main step, as provider/model. */
  model: string | null;
  /** How it was built: "fresh", "same" (as last time) or "edited" (PX3). */
  how: string;
  /** The version its prompt was taken from, while that one is kept. */
  fromVersion?: number | null;
}

export interface StepTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** A model call of the build: its instructions and its request, as they were sent. */
export interface ModelStep {
  kind: "model";
  label: string;
  purpose: string | null;
  model: string;
  system: string;
  messages: { role: string; text: string }[];
  tokens: StepTokens;
  /** At today's price; null when the model's price isn't known. */
  costUsd: number | null;
  status: "ok" | "error" | "cancelled";
  /** A fresh build's instructions came from (PX5): the app's template, or one changed in Settings, and when. */
  template?: { whose: "app" | "yours"; kind: string; name: string; changedAt?: string };
}

/** A check by code: what it checked, and what it found. */
export interface CodeStep {
  kind: "code";
  label: string;
  found: string;
}

export interface BuildRecordView extends RecordVersion {
  calls: number;
  tokens: StepTokens;
  costUsd: number | null;
  steps: (ModelStep | CodeStep)[];
}

export interface RecordAnswer {
  /** Newest first; empty when nothing was kept (made before records were). */
  versions: RecordVersion[];
  /** Which version is the one shown where the link was. */
  current: number | null;
  record: BuildRecordView | null;
}

/** The versions kept of how something was made (a lesson by its session, a roadmap draft by its plan…): no steps. */
export const getRecordVersions = (kind: RecordKind, id: string | number) => call<RecordAnswer>(`/api/records/${kind}/${encodeURIComponent(String(id))}?steps=0`);

/** One version with its steps: the one shown where the link was, or `version`. */
export function getRecord(kind: RecordKind, id: string | number, version?: number): Promise<RecordAnswer> {
  const path = `/api/records/${kind}/${encodeURIComponent(String(id))}`;
  if (version === undefined) return call<RecordAnswer>(path);
  return call<RecordAnswer>(`${path}?version=${version}`);
}
