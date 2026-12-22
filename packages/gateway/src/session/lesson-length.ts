import type { Band } from "../learner/band.ts";
import type { ConceptView, Store } from "../state/store.ts";

/**
 * How long a lesson is (LL1): as the learner chose for the concept, else by the study hours the roadmap gives it, so a
 * small idea gets a short lesson and a big one gets more steps and examples. (Before, every lesson was asked for the
 * same minutes, from the study time alone.)
 */
export const LESSON_LENGTHS = ["short", "standard", "long"] as const;
export type LessonLength = (typeof LESSON_LENGTHS)[number];

/** A concept of up to this many study hours gets a short lesson, and one of at least that many a long one. */
const SHORT_TO = 2;
const LONG_FROM = 7;

/** The length by the concept's study hours; standard when they aren't known. */
export function lengthByHours(estHours: number | null): LessonLength {
  if (estHours === null) return "standard";
  if (estHours <= SHORT_TO) return "short";
  return estHours >= LONG_FROM ? "long" : "standard";
}

/** The length a concept's lessons are written to. */
export const lengthFor = (concept: Pick<ConceptView, "estHours" | "lessonLength">): LessonLength => concept.lessonLength ?? lengthByHours(concept.estHours);

/** What the learner chose; null: by its hours again. */
export function setLessonLength(store: Store, conceptId: string, length: LessonLength | null): void {
  store.db.run("UPDATE concepts SET lesson_length = ? WHERE id = ?", length, conceptId);
}

/** Of the minutes a study time leaves for the explanation, how many a lesson of this length takes. */
const SHARE: Record<LessonLength, number> = { short: 0.6, standard: 1, long: 1.6 };
export const lessonMinutes = (minutes: number, length: LessonLength): number => Math.max(5, Math.round(minutes * SHARE[length]));

/** The youngest, whose lessons stay short whatever is asked (D100). */
const staysShort = (band: Band | null): boolean => !!band && band.lessonMinutes < 25;

/**
 * What the writer is told of the length, beside the minutes (which alone it hardly follows): how many parts. Nothing for
 * a standard one, nor of a long one for the youngest.
 */
export function lengthLine(length: LessonLength | undefined, band: Band | null): string | null {
  if (length === "short") return "This is a short lesson: one or two objectives, 2 or 3 sections and 1 or 2 worked examples. Teach the core idea and how to use it, and leave the rest out.";
  if (length !== "long" || staysShort(band)) return null;
  return "This is a long lesson: 5 or 6 sections and 3 or 4 worked examples, going from easy to hard. Build each step fully, show the special cases and where the idea stops working. The length is for depth: never pad it or say a thing twice.";
}

/** How many worked examples follow a guided lesson's reading (GU4), in words. */
const GUIDED_EXAMPLES: Record<LessonLength, string> = { short: "one or two", standard: "two or three", long: "three or four" };
export const guidedExamples = (length: LessonLength = "standard", band: Band | null = null): string => GUIDED_EXAMPLES[length === "long" && staysShort(band) ? "standard" : length];
