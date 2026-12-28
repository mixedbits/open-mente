import type { ConceptReport, ReportCard } from "../api.ts";
import { nextStepText } from "../goalHome/nextStep.ts";
import { directionOf, ratingOf, trendOf } from "./rating.ts";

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

/**
 * The tutor's comment (GI6c): one line on what went well and one on what to practice, written by code from the card
 * as it was kept. No model is called and nothing else is stored, so the same card always reads the same way.
 */
export interface TutorComment {
  wentWell: string;
  practice: string;
}

/** "Written from what is recorded on the card; no model is called." */
export const TUTOR_COMMENT_NOTE = "Written from what is recorded on the card; no model is called.";

const pct = (score: number): number => Math.round(score * 100);
const capitalize = (text: string): string => (text ? text[0]!.toUpperCase() + text.slice(1) : text);
const lowerFirst = (text: string): string => (text ? text[0]!.toLowerCase() + text.slice(1) : text);

/** "A", "A and B", or "A, B, and C". */
function titles(items: readonly { title: string }[]): string {
  const names = items.map((c) => c.title);
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/**
 * What went well: concepts mastered or proficient and holding up (not slipping, recovering or dipping), then those
 * placed out of; with no such concept, the checkpoint passed or the best score. Mix-ups fixed and objectives shown
 * are added when there are any.
 */
function wentWellLine(card: ReportCard): string {
  const at = card.passedAt;
  const holding = card.concepts.filter((c) => !c.placed && trendOf(c, at) === null);
  const mastered = holding.filter((c) => ratingOf(c) === "mastered");
  const proficient = holding.filter((c) => ratingOf(c) === "proficient");
  const placed = card.concepts.filter((c) => c.placed);
  const parts: string[] = [];
  if (mastered.length) parts.push(`${titles(mastered)} mastered`);
  if (proficient.length) parts.push(`${titles(proficient)} proficient`);
  if (placed.length) parts.push(`${titles(placed)} placed out`);
  if (!parts.length) {
    if (card.checkpoint) parts.push(`you passed the checkpoint at ${pct(card.checkpoint.score)}%`);
    else {
      const best = card.concepts.filter((c) => c.score !== null).sort((a, b) => b.score! - a.score!)[0];
      parts.push(best ? `${best.title} at ${pct(best.score!)}%` : "you passed the milestone");
    }
  }
  const fixed = mixUps(card).fixed.length;
  if (fixed) parts.push(`${fixed} mix-up${fixed === 1 ? "" : "s"} fixed`);
  const shown = card.concepts.reduce((n, c) => n + c.objectives.filter((o) => o.shown).length, 0);
  const objectives = card.concepts.reduce((n, c) => n + c.objectives.length, 0);
  if (shown) parts.push(`${shown} of ${objectives} objective${objectives === 1 ? "" : "s"} shown`);
  return `${capitalize(parts.join("; "))}.`;
}

/** How far a concept is from holding up, for the order of what to practice (most urgent first). */
function priorityOf(c: ConceptReport, at: string): number {
  const trend = trendOf(c, at);
  if (trend === "slipping" || trend === "recovering") return 0;
  if (trend === "dipping") return 1;
  return 2;
}

/** What one concept calls for in the practice line. */
function practiceStep(c: ConceptReport, at: string): string {
  const trend = trendOf(c, at);
  if (trend === "slipping") return `${c.title}: review it; good answers bring your score back over 80%`;
  if (trend === "recovering") return `${c.title}: keep going; more good answers bring your score back over 80%`;
  if (trend === "dipping") {
    const d = directionOf(c, at);
    return d?.way === "down" ? `${c.title}: review it; your score fell from ${d.from}% to ${d.now}%` : `${c.title}: review it`;
  }
  if (c.placed) return `${c.title}: show it holds up, in a lesson or in practice`;
  const step = nextStepText(c.next, new Date(at));
  return step ? `${c.title}: ${lowerFirst(step)}` : `${c.title}: practice it`;
}

/**
 * What to practice: the concepts not holding up at Mastered, most urgent first, each with what moves it up (GI2, with
 * its dates); then any open mix-ups and any slips; or, when everything is mastered and holding, keeping them fresh. When no concepts are recorded, it says so instead.
 */
function practiceLine(card: ReportCard): string {
  if (!card.concepts.length) return "No concepts are recorded for this milestone.";
  const at = card.passedAt;
  const needs = card.concepts
    .filter((c) => c.placed || ratingOf(c) !== "mastered" || trendOf(c, at) !== null)
    .sort((a, b) => priorityOf(a, at) - priorityOf(b, at));
  const parts = needs.map((c) => practiceStep(c, at));
  const { open, slips } = mixUps(card);
  if (open.length) {
    const concepts = [...new Set(open.map((x) => x.concept))];
    const which = open.length === 1 ? "the mix-up" : `the ${open.length} mix-ups`;
    parts.push(`clear ${which} still open on ${titles(concepts.map((title) => ({ title })))}`);
  }
  if (slips) parts.push("slow down and check each step");
  if (!parts.length) parts.push("all concepts are mastered: keep them fresh with your reviews");
  return `${capitalize(parts.join("; "))}.`;
}

/** The tutor's comment (GI6c): lines on what went well and what to practice, from the card as kept; no model call. */
export function tutorComment(card: ReportCard): TutorComment {
  return { wentWell: wentWellLine(card), practice: practiceLine(card) };
}
