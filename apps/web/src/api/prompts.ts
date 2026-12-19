import { call, sendAs } from "./http.ts";
import type { Estimate } from "./usage.ts";

// ---------- building again with the prompt chosen (PX3) ----------

/** A piece of a prompt in the editor: text, which can be changed, or material (a source, notes, a page) by its hash. */
export type PromptPiece = { text: string } | { material: string; label: string; words: number };

/** A piece as it is sent back: text, or material named by its hash. */
export type SentPiece = { text: string } | { material: string };

/** Fresh (as before), the same prompt as last time, or an edited one. */
export type PromptChoice =
  | { how: "fresh" }
  | { how: "same"; fromRecordId: number }
  | { how: "edited"; fromRecordId: number | null; system: SentPiece[]; user: SentPiece[] };

/**
 * What is built again: a lesson on a concept, a goal's roadmap (PX3); a raised target's additions, a concept's
 * problems, a worksheet, a check, a space's goals, suggested resources or a subject's syllabus (PX4).
 */
export type PromptKind = "lesson" | "plan" | "extension" | "practice" | "worksheet" | "checkpoint" | "space_goals" | "suggestions" | "syllabus";

/** What is built again, and what names it: a goal (by its slug) and what in it; a worksheet, a check or a subject by its id. */
export interface PromptTarget {
  kind: PromptKind;
  goal?: string;
  conceptId?: string | null;
  worksheet?: string;
  assessment?: string;
  subfield?: string;
  /** A raised target's level and what would prove it. */
  level?: string;
  note?: string | null;
  /** A concept's problems: how hard. */
  difficulty?: number;
}

/** A target's fields as the gateway reads them, those not said left out. */
export function targetFields(target: PromptTarget): Record<string, string | number> {
  const fields: Record<string, string | number | null | undefined> = {
    goal: target.goal,
    concept: target.conceptId,
    worksheet: target.worksheet,
    assessment: target.assessment,
    subfield: target.subfield,
    level: target.level,
    note: target.note,
    difficulty: target.difficulty,
  };
  const said: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null && value !== "") said[key] = value;
  }
  return said;
}

/** Where the editor starts: the version there is, a fresh prompt, or the edit a queue item was built with. */
export type PromptStart = "last" | "fresh" | { item: string };

export type PromptToEdit =
  | {
      available: true;
      start: "last" | "fresh" | "item";
      /** The version it is taken from, if any. */
      recordId: number | null;
      version: number | null;
      system: PromptPiece[];
      user: PromptPiece[];
      /** Its length in tokens, about. */
      tokens: number;
      /** What it leaves out as not about the goal, in words (PO3): a fresh roadmap's only. */
      leftOut?: string[];
      /** Whose profile it is made from (null: the learner has no name, "your"). */
      learnerName: string | null;
      /** Why **Edit…** isn't offered (a check, a worksheet over several concepts), or null (PX4). */
      noEdit?: string | null;
    }
  | { available: false; reason: string; learnerName: string | null; noEdit?: string | null };

/** The main step's prompt to edit, or to build with as last time: no model is called. */
export function getPromptToEdit(target: PromptTarget, start: PromptStart): Promise<PromptToEdit> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(targetFields(target))) params.set(key, String(value));
  if (typeof start === "string") params.set("start", start);
  else {
    params.set("start", "item");
    params.set("item", start.item);
  }
  return call<PromptToEdit>(`/api/prompts/${target.kind}?${params.toString()}`);
}

/** What building with an edited prompt costs, its input counted from its length. */
export const estimatePrompt = (target: PromptTarget, fromRecordId: number | null, system: SentPiece[], user: SentPiece[]) =>
  sendAs<{ tokens: number; estimate: Estimate | null }>("POST", "/api/prompts/estimate", { kind: target.kind, ...targetFields(target), fromRecordId, system, user });
