/** One model call's prompt: its instructions and its request. */
export interface PromptPair {
  system: string;
  user: string;
}

/**
 * The main step's prompt chosen for a build again (PX3, D137): **Same as last time** or **Edit…**, sent in place of the
 * prompt a fresh build would make. Only the main step (the lesson's writer, the planner) is replaced; its second tries
 * and repairs build on it, and every other step and every check by code runs as usual. Fresh is no chosen prompt.
 */
export interface ChosenPrompt {
  how: "same" | "edited";
  /** The version it was taken from; null for an edit that started from a fresh prompt. */
  fromRecordId: number | null;
  /** Its instructions. */
  system: string;
  /** Its request. */
  user: string;
  /**
   * A worksheet's or a check's (PX4): each concept's problem writer's prompt, by the concept's id, in place of
   * `system` and `user` (which are then empty). A concept not in it is written fresh.
   */
  byConcept?: Record<string, PromptPair>;
  /** A syllabus's (PX4): the levels it was chosen to write, as `rungsKey` names them; built only for those. */
  rungs?: string;
}

/** How a version was built: fresh, or with a chosen prompt. */
export type BuiltHow = "fresh" | ChosenPrompt["how"];

/** The prompt chosen for one concept of a worksheet or a check (PX4); null when it is written fresh. */
export function conceptPrompt(chosen: ChosenPrompt | null, conceptId: string): PromptPair | null {
  return chosen?.byConcept?.[conceptId] ?? null;
}

const FORM_CHANGED = "your edit to the prompt may have changed the part that asks for its form.";

/** What a build with an edited prompt says when the model's answer couldn't be read (after its second try or repairs). */
export const UNREADABLE_AFTER_EDIT = {
  lesson: `The model's answer wasn't a lesson the app can read: ${FORM_CHANGED}`,
  plan: `The model's answer wasn't a roadmap draft the app can read: ${FORM_CHANGED}`,
  extension: `The model's answer wasn't additions the app can read: ${FORM_CHANGED}`,
  practice: `The model's answers weren't problems the app can read: ${FORM_CHANGED}`,
  worksheet: `The model's answers weren't problems the app can read, so no worksheet was made: ${FORM_CHANGED}`,
  space_goals: `The model's answer wasn't recommended goals the app can read: ${FORM_CHANGED}`,
  suggestions: `The model's answer wasn't suggested resources the app can read: ${FORM_CHANGED}`,
  syllabus: `The model's answer wasn't a syllabus the app can read: ${FORM_CHANGED}`,
} as const;
