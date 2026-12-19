import type { ConceptReport, ReportCard } from "../api.ts";
import { nextStepText } from "../goalHome/nextStep.ts";

/**
 * A report card's ratings (GI6f), read from the card as it stood at the pass: one word for the milestone, and for each
 * concept a rating on one scale, the way its score was heading, whether it was slipping, and what moves it up next.
 */

/** The mark a score is held to (D126). */
const MARK = 0.8;
/** A change of this many points or more is up or down; less is steady. */
const MOVE_POINTS = 5;
/** How far back the direction looks: this many moments, or a week, whichever is nearer the pass. */
const BACK_MOMENTS = 5;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const percent = (x: number): number => Math.round(x * 100);

/** A concept's rating on one three-step scale. */
export type Rating = "learning" | "proficient" | "mastered";

export const RATING_NAME: Record<Rating, string> = { learning: "Learning", proficient: "Proficient", mastered: "Mastered" };
const RATING_DOTS: Record<Rating, string> = { learning: "●○○", proficient: "●●○", mastered: "●●●" };

export const ratingOf = (c: ConceptReport): Rating => c.level ?? "learning";

/** Its rating as dots, "●●○". */
export const dotsOf = (c: ConceptReport): string => RATING_DOTS[ratingOf(c)];

/**
 * Slipping: it has a level, but its recent answers had fallen under 80%. An early warning: the level is only lost
 * when the score is under 60% and two answers in a row fall short (D126). Not a placement with no work since.
 */
export const slipping = (c: ConceptReport): boolean => c.level !== null && !c.placed && c.score !== null && c.score < MARK;

/** Where its score was heading at the pass: up, steady or down, with the score it is compared with. */
export interface Direction {
  way: "up" | "steady" | "down";
  /** The score now and then, as whole percents. */
  now: number;
  from: number;
}

/**
 * The score at the pass compared with the score five moments back or a week back, whichever is nearer the pass (all
 * of them when there are fewer). Null with fewer than two scored moments: there is nothing to compare.
 */
export function directionOf(c: ConceptReport, passedAt: string): Direction | null {
  const scored = (c.history?.points ?? []).filter((p) => p.estimate !== null);
  if (c.score === null || scored.length < 2) return null;
  const weekBefore = new Date(passedAt).getTime() - WEEK_MS;
  const fiveBack = Math.max(0, scored.length - 1 - BACK_MOMENTS);
  const weekBack = scored.findLastIndex((p) => new Date(p.ts).getTime() <= weekBefore);
  const from = percent(scored[Math.max(fiveBack, weekBack)]!.estimate!);
  const now = percent(c.score);
  if (now - from >= MOVE_POINTS) return { way: "up", now, from };
  if (from - now >= MOVE_POINTS) return { way: "down", now, from };
  return { way: "steady", now, from };
}

/** "↑ 81% (from 64%)", "→ 96%", "↓ 69% (from 92%)"; the score alone with nothing to compare; "—" with no score. */
export function directionText(c: ConceptReport, passedAt: string): string {
  const d = directionOf(c, passedAt);
  if (!d) return c.score === null ? "—" : `${percent(c.score)}%`;
  if (d.way === "up") return `↑ ${d.now}% (from ${d.from}%)`;
  if (d.way === "down") return `↓ ${d.now}% (from ${d.from}%)`;
  return `→ ${d.now}%`;
}

/** What moves it up next, with its date when there is one. */
export function nextText(c: ConceptReport, passedAt: string): string {
  if (slipping(c)) return "Review it: a few good answers bring it back over 80%";
  if (c.placed) return "Show it holds up, in a lesson or in practice";
  if (c.level === "mastered") return "Mastered: keep it fresh with your reviews";
  return nextStepText(c.next, new Date(passedAt)) ?? "Practise it";
}

/** The warning for a slipping concept, as it stood at the pass: how far its answers had fallen, and what keeps its level. */
export function slipText(c: ConceptReport, passedAt: string): string {
  const d = directionOf(c, passedAt);
  const fell = d?.way === "down" ? `by the pass, your answers had fallen from ${d.from}% to ${d.now}%` : `by the pass, your recent answers were at ${percent(c.score!)}%`;
  return `${fell}. A short review keeps it ${RATING_NAME[ratingOf(c)].toLowerCase()}.`;
}

/** The milestone's rating in one word. */
export type CardRating = "Strong" | "Solid" | "Shaky";

/**
 * Strong: every concept proficient or better, none slipping, half or more mastered. Solid: every concept proficient
 * or better, none slipping. Shaky: passed, but a concept is slipping or still being learned.
 */
export function cardRating(card: ReportCard): CardRating {
  const { concepts } = card;
  if (concepts.some((c) => slipping(c) || ratingOf(c) === "learning")) return "Shaky";
  const mastered = concepts.filter((c) => ratingOf(c) === "mastered").length;
  return mastered * 2 >= concepts.length ? "Strong" : "Solid";
}

export const CARD_RATING_MEANS: Record<CardRating, string> = {
  Strong: "Every concept is proficient or better, nothing is slipping, and half or more are mastered.",
  Solid: "Every concept is proficient or better, and nothing is slipping.",
  Shaky: "Passed, but something below needs attention.",
};

/** "Checkpoint 83% · 2 mastered · 3 proficient · 1 slipping": the parts with none left out. */
export function cardCounts(card: ReportCard): string {
  const count = (rating: Rating) => card.concepts.filter((c) => ratingOf(c) === rating).length;
  const parts: string[] = [];
  if (card.checkpoint) parts.push(`Checkpoint ${percent(card.checkpoint.score)}%`);
  const counted: [number, string][] = [
    [count("mastered"), "mastered"],
    [count("proficient"), "proficient"],
    [count("learning"), "still learning"],
    [card.concepts.filter(slipping).length, "slipping"],
  ];
  for (const [n, what] of counted) if (n > 0) parts.push(`${n} ${what}`);
  return parts.join(" · ");
}
