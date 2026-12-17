/**
 * The kinds of thing the app makes whose instructions can be changed in Settings (PX5, D137). Checks and exams aren't
 * among them: they are always made from the app's prompt.
 */
export const EDITABLE_KINDS = [
  "plan",
  "extension",
  "lesson",
  "practice_math",
  "practice_science",
  "practice_programming",
  "practice_history",
  "practice_writing",
  "practice_art",
  "practice_skill",
  "space_goals",
  "suggestions",
  "syllabus",
] as const;

export type EditableKind = (typeof EDITABLE_KINDS)[number];

/** What a kind's prompt is called in a sentence: "your lesson prompt". */
export const KIND_NOUNS: Record<EditableKind, string> = {
  plan: "roadmap",
  extension: "raised-target",
  lesson: "lesson",
  practice_math: "math practice",
  practice_science: "science practice",
  practice_programming: "programming practice",
  practice_history: "history practice",
  practice_writing: "writing practice",
  practice_art: "art practice",
  practice_skill: "skill practice",
  space_goals: "recommended goals",
  suggestions: "suggested resources",
  syllabus: "syllabus",
};

const PRACTICE_KINDS: Record<string, EditableKind> = {
  math: "practice_math",
  science: "practice_science",
  programming: "practice_programming",
  history: "practice_history",
  writing: "practice_writing",
  "visual-art": "practice_art",
  skill: "practice_skill",
};

/** The kind of a subject pack's practice, by the pack's id; null for a pack that isn't listed. */
export function practiceKind(packId: string): EditableKind | null {
  return PRACTICE_KINDS[packId] ?? null;
}

export function isEditableKind(kind: string): kind is EditableKind {
  return (EDITABLE_KINDS as readonly string[]).includes(kind);
}
