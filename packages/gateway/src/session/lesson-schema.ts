import type { FigureItem } from "../packs/plugin/pack.ts";
import { z } from "zod";
import { namedWorksIn } from "./suggested.ts";
import type { SchoolGrade } from "../state/store.ts";
import { choiceFields } from "../packs/choice.ts";
import { FIGURE_CHARS, safeScript } from "../draw/figure.ts";
import { atMost, optionalText, points, text, validItems } from "../lenient.ts";

// A lesson costs real money to write, so its limits are trimmed to, never failed on (lenient.ts).
// Only what's missing or unusable (no sections, no key ideas) sends the model back to try again.

/** An objective's id is its place in the lesson's objectives (LQ1): "O1" for the first, then "O2" and "O3". */
export const objectiveId = (index: number): string => `O${index + 1}`;

/** The objective a worked example or check question says it serves, read leniently: "O2", "o2" or 2; anything else is none. */
const objectiveRef = z.unknown().transform((value): string | undefined => {
  const n = /^\s*O?([1-3])\s*$/i.exec(String(value ?? ""))?.[1];
  if (!n) return undefined;
  return objectiveId(Number(n) - 1);
});

const WorkedExampleSchema = z.object({
  problem: text(2000, 5),
  steps: text(6000, 5),
  answer: z.coerce.string().trim().max(500).nullish(),
  /** Independent SymPy computation of the answer (math and science). */
  check: z.string().trim().max(2000).nullish(),
  variables: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,15}$/)).max(6).default([]),
  /** Programming: the complete example program (Python), run against `tests` before it's shown. */
  code: z.string().max(6000).nullish(),
  /** Programming: assert statements, one per line, that the example's code must pass. */
  tests: z.string().max(4000).nullish(),
  /** The objective it serves (LQ1). Lessons written before have none. */
  objective: objectiveRef.optional(),
});

/** A figure of the learner's course document placed in a lesson's section (D97). `code` is how the writer named it, until it is resolved. */
export interface LessonFigure {
  id: string;
  caption: string;
  page: number;
  code?: string;
  /** The course reading it is from (SC2b), when not the goal's own document. */
  from?: string;
}
/** The codes a writer put in a section's "figures", read leniently. */
const figureCodes = (value: unknown): LessonFigure[] =>
  (Array.isArray(value) ? value : [])
    .filter((x): x is string => typeof x === "string" && /^\s*F\d{1,3}\s*$/i.test(x))
    .slice(0, 4)
    .map((code) => ({ id: "", caption: "", page: 0, code: code.trim() }));

/** A section's text: its explanation, with room for the one figure it may hold (FE4), whose spec can be long. Edits and changes keep the same limit. */
export const SECTION_BODY_CHARS = 6000 + FIGURE_CHARS;

/** A figure the writer drew for a section (FE4): FigureScript lines or a legacy JSON object. */
const drawnSpec = (value: unknown): string | undefined => {
  if (Array.isArray(value)) {
    let size = 0;
    for (const line of value) {
      if (typeof line !== "string" || /[\r\n]/.test(line)) return undefined;
      size += line.length + 1;
      if (size > FIGURE_CHARS + 1) return undefined;
    }
    return safeScript(value.join("\n")) ?? undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const spec = JSON.stringify(value);
  return spec.length <= FIGURE_CHARS ? spec : undefined;
};

export const LessonSchema = z.object({
  title: text(160, 2),
  // What the learner will be able to do, the structure the lesson follows and a harder task for afterwards (LD1, D117).
  // Let go rather than failing the lesson: it stands without them. (Lessons written before have none of the three.)
  objectives: validItems(3, text(300, 5)).catch([]).optional(),
  structure: z.enum(["5e", "direct", "gradual-release"]).nullish().catch(null),
  stretch: optionalText(800).catch(null).optional(),
  intro: text(2000, 10),
  // (A section's artworks are named by the writer and looked up by the app, D89; unusable ones are left out.)
  /** Something to try, notice or work out before the explanation (D101): the steps of one short activity. Empty when none fits. */
  // Let go rather than failing the lesson: it stands without it. (Lessons written before have none of the three.)
  explore: validItems(5, text(400, 3)).catch([]).optional(),
  // A section may carry the one rule it teaches (shown in a box of its own) and a margin note (a hint or a side fact).
  sections: atMost(6, z.object({ heading: text(120, 2), body: text(SECTION_BODY_CHARS, 10), rule: optionalText(400).catch(null).optional(), note: optionalText(400).catch(null).optional(), artworks: z.unknown().transform(namedWorksIn).optional(), figures: z.unknown().transform(figureCodes).optional(), figure: z.unknown().transform(drawnSpec).optional() })).refine((a) => a.length >= 1, "at least one section"),
  // Code and checks can't be shortened: an example that doesn't fit is left out, not the lesson.
  workedExamples: validItems(4, WorkedExampleSchema).default([]),
  keyIdeas: atMost(6, text(400, 3)).refine((a) => a.length >= 1, "at least one key idea"),
  commonMistakes: atMost(5, text(400, 3)).default([]),
  cards: atMost(8, z.object({ front: text(400, 3), back: text(800, 1) })).refine((a) => a.length >= 1, "at least one flashcard"),
  checkQuestions: atMost(
    3,
    z.object({
      /** "problem": worked out by hand (math and the hard sciences); "explain": a question about the idea; "choice": multiple choice (MC2, D102). */
      kind: z.enum(["problem", "explain", "choice"]).catch("explain").default("explain"),
      question: text(800, 5),
      // A problem's rubric can name its result alone ("9").
      rubric: points(5, text(300, 1)).refine((a) => a.length >= 1, "a rubric"),
      /** A problem's final answer, and an independent SymPy computation of it (as for worked examples). */
      // Let go rather than failing the lesson: the question stands without them.
      answer: z.coerce.string().trim().max(500).nullish().catch(null),
      check: z.string().trim().max(2000).nullish().catch(null),
      variables: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,15}$/)).max(6).nullish().catch(null),
      /** Multiple choice: the options, the 0-based key, the mistake behind each wrong option, and (math) each option as plain math. */
      // Let go rather than failing the lesson: a choice question without usable options isn't asked.
      options: z.array(z.string().trim().min(1).max(500)).max(6).nullish().catch(null),
      correct: z.coerce.number().int().min(0).nullish().catch(null),
      mistakes: choiceFields.mistakes,
      values: z.array(z.coerce.string().trim().min(1).max(500)).max(6).nullish().catch(null),
      /** The objective it serves (LQ1). Lessons written before have none. */
      objective: objectiveRef.optional(),
    }),
  ).refine(
    (a) => a.length >= 1,
    "at least one check question",
  ),
  /** The concept is far too broad for one session: what this lesson had to leave out (H3). Null when it fits. */
  tooBig: optionalText(400),
}).transform((lesson) => {
  // A lesson shows each work once, and six at most: every one is a lookup when the lesson opens.
  const seen = new Set<string>();
  const sections = lesson.sections.map((s) => {
    if (!s.artworks) return s;
    const artworks = s.artworks.filter((w) => {
      const key = `${w.artist ?? ""}|${w.title}`.toLowerCase();
      if (seen.has(key) || seen.size >= 6) return false;
      seen.add(key);
      return true;
    });
    return { ...s, artworks };
  });
  return { ...lesson, sections };
});
export type Lesson = z.infer<typeof LessonSchema>;
export type WorkedExample = Lesson["workedExamples"][number] & { verified: boolean };
/** A check question, its final answer marked as computed independently when it was (math and science). */
/** (Lessons written before check problems have no `kind`: those are "explain".) */
export type CheckQuestion = Omit<Lesson["checkQuestions"][number], "kind"> & {
  /** "figure": set by a plugin, answered on its figure and graded by it (CH3b); all of it is in `item`. */
  kind?: "problem" | "explain" | "choice" | "figure";
  item?: FigureItem;
  verified?: boolean;
  /** Asked for while checking (CK2): graded, but practice only: not mastery evidence, not in the lesson's check score. */
  extra?: boolean;
};
/** How a lesson written for a grade reads, measured by code (D100): the reading grade (English), the words a sentence, and whether it was asked for again, simpler. */
export interface LessonReading {
  grade: number | null;
  sentenceWords: number;
  for: SchoolGrade;
  rewritten: boolean;
}
export type VerifiedLesson = Omit<Lesson, "workedExamples" | "checkQuestions"> & {
  workedExamples: WorkedExample[];
  checkQuestions: CheckQuestion[];
  reading?: LessonReading;
  /** The entry of the learner's syllabus or exam specification this concept covers, as the roadmap recorded it (LD1): never the lesson writer's own. */
  standard?: string;
  /**
   * What grading reads of the lesson, kept as it was built once its text is first changed in the conversation (LC1):
   * the key ideas the graders hold answers to, and the sections' headings a teach-back's gaps point back to. Absent:
   * the lesson's own, never changed.
   */
  grading?: LessonGrading;
  /** A guided lesson (GU1b, D169): its readings are its body, so it has no sections of its own; its check is written from them. */
  guided?: boolean;
};

/** What grading reads of a lesson (LC1): see `VerifiedLesson.grading`. */
export interface LessonGrading {
  keyIdeas: string[];
  places: string[];
}

/** The key ideas the graders hold answers to: as built, whatever the conversation has changed since (LC1). */
export function gradingKeyIdeas(lesson: VerifiedLesson): string[] {
  return lesson.grading?.keyIdeas ?? lesson.keyIdeas;
}

/** The places in the lesson a teach-back's gaps point back to: its sections' headings, as built (LC1). */
export function teachPlaces(lesson: VerifiedLesson): string[] {
  return lesson.grading?.places ?? lesson.sections.map((s) => s.heading);
}

/** How many check questions a lesson can hold, with the ones asked for while checking. */
export const MAX_CHECKS = 12;
