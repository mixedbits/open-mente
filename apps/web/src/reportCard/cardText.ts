import type { ConceptReport, ReportCard } from "../api.ts";
import { nextStepText } from "../goalHome/nextStep.ts";
import { shortDay } from "../practice/scoreWorking.ts";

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

/** The mark a score and later answers are held to (D126). */
const MARK = 0.8;

/** What the two columns mean, said once above them. */
export const COLUMNS_KEY =
  "Level is what you've earned: Proficient at 80% (on a lesson's check or in practice), Mastered once you've practised it and answered well again two or more days later. " +
  "Recent answers is how your latest answers went, the newest counting most: it can dip below a level you've earned without losing it.";

/** Mastered, but its recent answers have fallen under the mark. */
const slipping = (c: ConceptReport): boolean => c.level === "mastered" && c.score !== null && c.score < MARK;

/** When it reached the level it had at the pass, from its history; null when that isn't among the moments kept. */
function reachedOn(c: ConceptReport): string | null {
  const change = c.history?.changes.findLast((x) => x.to === c.level);
  return change ? shortDay(change.ts) : null;
}

/** Why a concept has its level, under it: how it was earned and since when, or what it lacked. */
export function levelWhy(c: ConceptReport): string {
  if (c.placed) return "From your starting-point check";
  const day = reachedOn(c);
  const since = (how: string): string => (day ? `Since ${day} · ${how}` : how);
  if (c.level === "mastered") {
    const how = since("Practised, then answered well again two or more days later");
    return slipping(c) ? `${how}. Your recent answers have slipped` : how;
  }
  if (c.level === "proficient") return since("Not mastered yet: that takes practice, then good answers two or more days later");
  // No level with a score at the mark: too few answers back it, and no lesson's check was passed.
  if (c.score !== null && c.score >= MARK) return "Good answers, but too few yet: a passed lesson check or more practice makes it proficient";
  return "Not at 80% yet";
}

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

/** One line on what went well: the concepts mastered (and holding up), else those with a high score, else the best one. */
export function wentWellText(card: ReportCard): string | null {
  const strong = card.concepts.filter((c) => (c.level === "mastered" && !slipping(c)) || (c.score !== null && c.score >= 0.9));
  if (strong.length) return `${strong.map((c) => c.title).join(", ")}: ${strong.every((c) => c.level === "mastered") ? "mastered" : "strong"}.`;
  const best = [...card.concepts].filter((c) => c.score !== null).sort((a, b) => b.score! - a.score!)[0];
  return best ? `${best.title}, at ${pct(best.score!)}.` : null;
}

/**
 * What to keep practising: each concept not mastered then, with what was left to its next level and when (GI2); and a
 * mastered one whose recent answers had slipped, to review.
 */
export function keepPractising(card: ReportCard): { title: string; text: string }[] {
  const at = new Date(card.passedAt);
  return card.concepts
    .filter((c) => c.level !== "mastered" || slipping(c))
    .map((c) => ({ title: c.title, text: practiseText(c, at) }));
}

function practiseText(c: ConceptReport, at: Date): string {
  if (slipping(c)) return `Review it: your recent answers are at ${pct(c.score!)}. It stays mastered for now, but another miss or two could drop it to proficient.`;
  return nextStepText(c.next, at) ?? (c.placed ? "Placed out: a lesson or practice shows it holds up." : "Practise it.");
}

/** Whether any concept's lessons named objectives: the card has an Objectives column only then. */
export const hasObjectives = (card: ReportCard): boolean => card.concepts.some((c) => c.objectives.length > 0);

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
