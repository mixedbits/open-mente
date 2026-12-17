import type { ConceptReport, ReportCard } from "../api.ts";
import { nextStepText } from "../goalHome/nextStep.ts";

/** What a report card says beyond its numbers (GI6), worked out from them: no model is called. */

const pct = (score: number) => `${Math.round(score * 100)}%`;

/** A concept's level as the card says it. */
export function levelText(c: ConceptReport): string {
  if (c.placed) return "Placed out";
  if (c.level === "mastered") return "Mastered";
  if (c.level === "proficient") return "Proficient";
  return "In progress";
}

/** Its score, or that there was no graded work. */
export const scoreText = (c: ConceptReport): string => (c.score === null ? "—" : pct(c.score));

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

/** One line on what went well: the concepts mastered, else those with a high score, else the best one. */
export function wentWellText(card: ReportCard): string | null {
  const strong = card.concepts.filter((c) => c.level === "mastered" || (c.score !== null && c.score >= 0.9));
  if (strong.length) return `${strong.map((c) => c.title).join(", ")}: ${strong.every((c) => c.level === "mastered") ? "mastered" : "strong"}.`;
  const best = [...card.concepts].filter((c) => c.score !== null).sort((a, b) => b.score! - a.score!)[0];
  return best ? `${best.title}, at ${pct(best.score!)}.` : null;
}

/** What to keep practising: each concept not mastered then, with what was left to its next level and when (GI2). */
export function keepPractising(card: ReportCard): { title: string; text: string }[] {
  const at = new Date(card.passedAt);
  return card.concepts
    .filter((c) => c.level !== "mastered")
    .map((c) => ({ title: c.title, text: nextStepText(c.next, at) ?? (c.placed ? "Placed out: a lesson or practice shows it holds up." : "Practise it.") }));
}

/** How it was passed, in a line. */
export function passedByText(card: ReportCard): string {
  const day = new Date(card.passedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  if (card.checkpoint) return `Passed on ${day} with its checkpoint at ${pct(card.checkpoint.score)}.`;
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
