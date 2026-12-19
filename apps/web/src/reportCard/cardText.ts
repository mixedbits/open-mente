import type { ConceptReport, ReportCard } from "../api.ts";

/** What a report card says beyond its numbers (GI6), worked out from them: no model is called. */

/**
 * A checkpoint's question on one line: a formula shown apart ("$$…$$") is drawn in the line, and a question the card
 * cut short (at 240 characters, ending "…") in the middle of a formula loses that formula's start, not just its end.
 */
export function questionLine(text: string): string {
  const cut = text.endsWith("…") ? `${withoutOpenFormula(text.slice(0, -1)).trimEnd()}…` : text;
  return cut.replace(/\$\$([^$]+)\$\$/g, "$$$1$$").replace(/\s+/g, " ").trim();
}

/** The text up to a formula left open at its end ("$$…" or "$…"); the text itself when none is. */
function withoutOpenFormula(text: string): string {
  const doubles = text.split("$$").length - 1;
  if (doubles % 2 === 1) return text.slice(0, text.lastIndexOf("$$"));
  // Single "$" outside the "$$" pairs (blanked, keeping the places), not escaped.
  const singles = [...text.replace(/\$\$/g, "  ").matchAll(/(?<!\\)\$/g)];
  if (singles.length % 2 === 1) return text.slice(0, singles[singles.length - 1]!.index);
  return text;
}

/** "2 of 3 objectives shown", or nothing when its lessons named none. */
export function objectivesText(c: ConceptReport): string | null {
  if (!c.objectives.length) return null;
  const shown = c.objectives.filter((o) => o.shown).length;
  return `${shown} of ${c.objectives.length} objective${c.objectives.length === 1 ? "" : "s"} shown`;
}

/** Lessons, practice and time over the whole milestone. */
export function effortText(card: ReportCard): string {
  const lessons = card.concepts.reduce((n, c) => n + c.lessons, 0);
  const practice = card.concepts.reduce((n, c) => n + c.practice, 0);
  const minutes = card.concepts.reduce((n, c) => n + c.minutes, 0);
  const time = minutes >= 90 ? `${Math.round((minutes / 60) * 10) / 10} hours` : `${minutes} minutes`;
  return `${lessons} lesson${lessons === 1 ? "" : "s"} (about ${time} in them) and ${practice} practice answer${practice === 1 ? "" : "s"}`;
}

/** Whether any concept's lessons named objectives: the card has an Objectives column only then. */
export const hasObjectives = (card: ReportCard): boolean => card.concepts.some((c) => c.objectives.length > 0);

/** How it was passed, in a line. */
export function passedByText(card: ReportCard): string {
  const day = new Date(card.passedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  // (Its score is in the line of counts above.)
  if (card.checkpoint) return `Passed on ${day} at its checkpoint.`;
  return `Passed on ${day}: every concept was already proficient or placed out of.`;
}

/** The mix-ups found on the way, fixed and still open, each with its concept; and the slips counted (GI4). */
export function mixUps(card: ReportCard): { fixed: { concept: string; text: string }[]; open: { concept: string; text: string }[]; slips: number } {
  return {
    fixed: card.concepts.flatMap((c) => c.mixUpsFixed.map((text) => ({ concept: c.title, text }))),
    open: card.concepts.flatMap((c) => c.mixUpsOpen.map((text) => ({ concept: c.title, text }))),
    slips: card.concepts.reduce((n, c) => n + c.slips, 0),
  };
}

/** "3 slips in the steps: slow down and check each step." */
export const slipsText = (slips: number): string => `${slips} slip${slips === 1 ? "" : "s"} in the steps: slow down and check each step.`;

/** Said on a card from before a roadmap change. */
export const EARLIER_CARD = "From before the roadmap changed: the milestone has to be passed again.";
