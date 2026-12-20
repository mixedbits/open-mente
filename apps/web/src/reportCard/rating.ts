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

/**
 * "↑ 81% (from 64%)", "→ 96%", "↓ 69% (from 92%)"; the score alone with nothing to compare; "—" with no score. A
 * placement with no work since says so: its score is the starting-point check's, not work on the concept.
 */
export function directionText(c: ConceptReport, passedAt: string): string {
  if (c.placed) return "Placed out";
  const d = directionOf(c, passedAt);
  if (!d) return c.score === null ? "—" : `${percent(c.score)}%`;
  if (d.way === "up") return `↑ ${d.now}% (from ${d.from}%)`;
  if (d.way === "down") return `↓ ${d.now}% (from ${d.from}%)`;
  return `→ ${d.now}%`;
}

/**
 * How a concept with a level was holding up at the pass, by its score and its direction together, so the two never
 * disagree: under 80% and not climbing is slipping; under 80% and climbing, recovering; still at 80% but down five
 * points or more, dipping; otherwise holding (null). An early warning: the level itself is only lost when the score is
 * under 60% and two answers in a row fall short (D126). None for a concept with no level, or placed with no work since.
 */
export type Trend = "slipping" | "recovering" | "dipping";

export function trendOf(c: ConceptReport, passedAt: string): Trend | null {
  if (c.level === null || c.placed || c.score === null) return null;
  const way = directionOf(c, passedAt)?.way;
  // The score as the card shows it: one shown as 80% isn't called under 80%.
  if (percent(c.score) < percent(MARK)) return way === "up" ? "recovering" : "slipping";
  return way === "down" ? "dipping" : null;
}

/** Under 80% at the pass, whichever way it was going: what the card warns of. */
export const needsAttention = (c: ConceptReport, passedAt: string): boolean => {
  const trend = trendOf(c, passedAt);
  return trend === "slipping" || trend === "recovering";
};

/** What moves it up next, with its date when there is one. */
export function nextText(c: ConceptReport, passedAt: string): string {
  const trend = trendOf(c, passedAt);
  if (trend === "slipping") return "Review it: a few good answers bring it back over 80%";
  if (trend === "recovering") return "Keep going: a few more good answers bring it back over 80%";
  if (c.placed) return "Show it holds up, in a lesson or in practice";
  if (c.level === "mastered") return "Mastered: keep it fresh with your reviews";
  return nextStepText(c.next, new Date(passedAt)) ?? "Practise it";
}

/**
 * The warning for a concept under 80% at the pass, as it stood then: "Limits is slipping: …" or "Limits is
 * recovering: …", with how its answers had moved and what keeps its level. Null for one that isn't under 80%.
 */
export function warningOf(c: ConceptReport, passedAt: string): { trend: "slipping" | "recovering"; text: string } | null {
  const trend = trendOf(c, passedAt);
  if (trend !== "slipping" && trend !== "recovering") return null;
  const d = directionOf(c, passedAt);
  const level = RATING_NAME[ratingOf(c)].toLowerCase();
  if (trend === "recovering") return { trend, text: `by the pass, your answers had climbed from ${d!.from}% to ${d!.now}%, still under 80%. A few more good answers bring it back.` };
  const fell = fellText(c, d);
  return { trend, text: `by the pass, ${fell}. A short review keeps it ${level}.` };
}

/** How a slipping concept's answers had moved: fallen, steady ("not climbing"), or just where they were with nothing to compare. */
function fellText(c: ConceptReport, d: Direction | null): string {
  if (d?.way === "down") return `your answers had fallen from ${d.from}% to ${d.now}%`;
  if (d) return `your recent answers were at ${d.now}%, and not climbing`;
  return `your recent answers were at ${percent(c.score!)}%`;
}

/** The milestone's rating in one word. */
export type CardRating = "Strong" | "Solid" | "Shaky";

/**
 * Strong: every concept proficient or better and holding (none slipping, recovering or dipping), half or more
 * mastered. Solid: every concept proficient or better and at 80% or more (some may be dipping). Shaky: passed, but a
 * concept is under 80% or still being learned.
 */
export function cardRating(card: ReportCard): CardRating {
  const { concepts, passedAt } = card;
  if (concepts.some((c) => needsAttention(c, passedAt) || ratingOf(c) === "learning")) return "Shaky";
  const mastered = concepts.filter((c) => ratingOf(c) === "mastered").length;
  const holding = concepts.every((c) => trendOf(c, passedAt) === null);
  return holding && mastered * 2 >= concepts.length ? "Strong" : "Solid";
}

export const CARD_RATING_MEANS: Record<CardRating, string> = {
  Strong: "Every concept is proficient or better, none is slipping, recovering or dipping, and half or more are mastered.",
  Solid: "Every concept is proficient or better and at 80% or more.",
  Shaky: "Passed, but something below needs attention.",
};

/** What the dots and the words beside them mean, under the table. */
export const LEGEND =
  "●●● Mastered · ●●○ Proficient · ●○○ Learning. For a proficient or mastered concept, slipping: under 80% and not climbing; recovering: under 80% and climbing; " +
  "dipping: at 80% or more, but down 5 points or more. Direction: your score at the pass against a week or five rounds of work earlier.";

/** "Checkpoint 83% · 2 mastered · 3 proficient · 1 slipping": the parts with none left out. */
export function cardCounts(card: ReportCard): string {
  const count = (rating: Rating) => card.concepts.filter((c) => ratingOf(c) === rating).length;
  const parts: string[] = [];
  if (card.checkpoint) parts.push(`Checkpoint ${percent(card.checkpoint.score)}%`);
  const counted: [number, string][] = [
    [count("mastered"), "mastered"],
    [count("proficient"), "proficient"],
    [count("learning"), "still learning"],
    ...(["slipping", "recovering", "dipping"] as const).map((trend): [number, string] => [card.concepts.filter((c) => trendOf(c, card.passedAt) === trend).length, trend]),
  ];
  for (const [n, what] of counted) if (n > 0) parts.push(`${n} ${what}`);
  return parts.join(" · ");
}
