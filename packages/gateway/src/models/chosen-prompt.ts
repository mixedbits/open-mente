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
}

/** How a version was built: fresh, or with a chosen prompt. */
export type BuiltHow = "fresh" | ChosenPrompt["how"];

/** What a build with an edited prompt says when the model's answer couldn't be read (after its second try or repairs). */
export const UNREADABLE_AFTER_EDIT = {
  lesson: "The model's answer wasn't a lesson the app can read: your edit to the prompt may have changed the part that asks for its form.",
  plan: "The model's answer wasn't a roadmap draft the app can read: your edit to the prompt may have changed the part that asks for its form.",
} as const;
