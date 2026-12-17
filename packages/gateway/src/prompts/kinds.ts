import { SUGGEST_SYSTEM } from "../library/library.ts";
import { practicePack } from "../packs/registry.ts";
import { EXTEND_SYSTEM } from "../planner/extend.ts";
import { PLANNER_SYSTEM } from "../planner/prompt.ts";
import { LESSON_SLOTS, LESSON_TEMPLATE, MORE_SYSTEM } from "../session/lesson-prompt.ts";
import { RECOMMEND_SYSTEM } from "../space/recommend.ts";
import { SYLLABUS_SYSTEM } from "../standing/fields.ts";
import { KIND_NOUNS, type EditableKind } from "./kind-names.ts";
import { constantTemplate, type TemplatePiece } from "./template.ts";

/**
 * Every kind of thing the app makes with a prompt, as Settings → Prompts lists it (PX5, D137): what it is, and the
 * app's instructions for it as a template. Checks and exams are listed read only: they are always made from the
 * app's prompt, and so are a lesson's parts for its check questions (locked in its template). Tutor chats aren't listed.
 */

export type ReadOnlyKind = "checks" | "check_questions";
export type PromptKindId = EditableKind | ReadOnlyKind;

export interface PromptKindInfo {
  id: PromptKindId;
  group: string;
  name: string;
  /** What its prompt is called in a sentence: "the app's lesson prompt". */
  noun: string;
  description: string;
  readOnly: boolean;
  /** The slots the app fills, each with what it puts there. */
  slots: { name: string; description: string }[];
  /** The app's instructions. */
  app: TemplatePiece[];
  /** A read-only kind written with each subject's instructions (checks): the app's for each. */
  variants?: { label: string; app: TemplatePiece[] }[];
}

/** The subject packs with practice, in the order they are listed, with their names. */
const PACKS: { pack: string; kind: EditableKind; label: string }[] = [
  { pack: "math", kind: "practice_math", label: "Math" },
  { pack: "science", kind: "practice_science", label: "Science" },
  { pack: "programming", kind: "practice_programming", label: "Programming" },
  { pack: "history", kind: "practice_history", label: "History" },
  { pack: "writing", kind: "practice_writing", label: "Writing" },
  { pack: "visual-art", kind: "practice_art", label: "Art" },
  { pack: "skill", kind: "practice_skill", label: "Skills" },
];

/** What Settings says of worksheets: they aren't listed twice. */
export const WORKSHEETS_NOTE = "Worksheets are written with the practice prompts above: a change to one is used on worksheets too.";

/** What a read-only kind says: checks are always made from the app's prompt. */
export const CHECKS_NOTE = "Checks are always made from the app's prompt: they measure the learner, and what a check asks is what it accepts. A practice prompt changed here isn't used for them.";

function packSystem(pack: string): string {
  return practicePack(pack)!.system;
}

function fixed(id: EditableKind, group: string, name: string, description: string, text: string): PromptKindInfo {
  return { id, group, name, noun: KIND_NOUNS[id], description, readOnly: false, slots: [], app: constantTemplate(text) };
}

function practiceInfo(entry: (typeof PACKS)[number]): PromptKindInfo {
  const subject = entry.label.toLowerCase();
  const description = `What the problem writer is told for ${subject} practice: in a lesson, with 5 more problems, and on a worksheet.`;
  return fixed(entry.kind, "Practice", `Practice: ${entry.label}`, description, packSystem(entry.pack));
}

function slotsOf(described: Readonly<Record<string, string>>): PromptKindInfo["slots"] {
  return Object.entries(described).map(([name, description]) => ({ name, description }));
}

/** Every kind, in the order Settings lists them. */
export function promptKinds(): PromptKindInfo[] {
  return [
    fixed("plan", "Roadmaps", "Roadmaps", "What the planner is told when it plans a goal's roadmap, or plans it again.", PLANNER_SYSTEM),
    fixed("extension", "Roadmaps", "Raised-target additions", "What the planner is told when a goal's target is raised: only what the higher level adds.", EXTEND_SYSTEM),
    {
      id: "lesson",
      group: "Lessons",
      name: "Lessons",
      noun: KIND_NOUNS.lesson,
      description: "What the lesson writer is told: how a lesson is designed, and the rules for its parts. Its parts for check questions are always the app's.",
      readOnly: false,
      slots: slotsOf(LESSON_SLOTS),
      app: [...LESSON_TEMPLATE],
    },
    ...PACKS.map(practiceInfo),
    fixed("space_goals", "Research", "Recommended goals", "What a research space's goals are recommended with, from its document's sections.", RECOMMEND_SYSTEM),
    fixed("suggestions", "Research", "Suggested resources", "What resources for a goal's concepts are suggested with.", SUGGEST_SYSTEM),
    fixed("syllabus", "Standing", "A subject's syllabus", "What a subject's levels are written with, on Standing.", SYLLABUS_SYSTEM),
    {
      id: "checks",
      group: "Checks and exams",
      name: "Checkpoints, starting checks and Standing exams",
      noun: "check",
      description: "Their questions are written with each subject's practice prompt: always the app's.",
      readOnly: true,
      slots: [],
      app: constantTemplate(packSystem(PACKS[0]!.pack)),
      variants: PACKS.map((p) => ({ label: p.label, app: constantTemplate(packSystem(p.pack)) })),
    },
    {
      id: "check_questions",
      group: "Checks and exams",
      name: "Check questions added to a lesson",
      noun: "check question",
      description: "What more check questions are written with, when a lesson's objectives need them. A lesson's own check questions are asked for in the lesson's prompt, by its parts for them, which are always the app's.",
      readOnly: true,
      slots: [],
      app: constantTemplate(MORE_SYSTEM),
    },
  ];
}

/** A kind by its id; null when the app has no such kind. */
export function promptKind(id: string): PromptKindInfo | null {
  return promptKinds().find((k) => k.id === id) ?? null;
}
