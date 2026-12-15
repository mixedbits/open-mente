import { atLeastProficient, type ConceptView } from "../api.ts";
import { nextStepText } from "./nextStep.ts";

/** What the two levels mean (D126), in plain words. */
export const LEVELS_HINT = "Proficient: you passed its check. Mastered: you practised it and it held up on a later day.";

/** A proficient or mastered concept's tag: its level, in the tag style; placed out by the starting-point check is proficient. */
function levelLabel(c: ConceptView): { label: string; badge: string; title: string } {
  if (c.status === "mastered") return { label: "Mastered", badge: "ok", title: LEVELS_HINT };
  if (c.placed) return { label: "Proficient", badge: "proficient", title: `You showed you know this in the starting-point check. ${LEVELS_HINT}` };
  return { label: "Proficient", badge: "proficient", title: LEVELS_HINT };
}

/**
 * A concept's label on the roadmap. Exactly one concept is "Up next" (what a session will teach), shown above
 * its title; other unlocked ones have no label, as their row's button says what to do. A locked one names what it
 * waits for ("After: Limits"); in relaxed mode, where you may skip ahead, it's a softer "Not yet" with the same hint on hover.
 */
export function conceptLabel(
  c: ConceptView,
  next: ConceptView | undefined,
  byId: Map<string, ConceptView>,
  mode: "relaxed" | "strict",
): { label: string; badge: string; title?: string } | null {
  if (c.subgoal && !atLeastProficient(c.status)) {
    return c.subgoal.planned
      ? { label: `${c.subgoal.mastered} of ${c.subgoal.total} in ${c.subgoal.shared ? "that goal" : "its roadmap"}`, badge: "soft", title: c.subgoal.shared ? `Covered by your goal "${c.subgoal.statement}"; it's done when that goal's roadmap is` : "This topic has its own roadmap; it's done when that roadmap is" }
      : { label: "Own roadmap, not planned yet", badge: "soft" };
  }
  if (c.big && !atLeastProficient(c.status)) return { label: "Big topic", badge: "soft", title: "A whole subject in itself: it gets its own roadmap when you reach it" };
  if (c.sameAs && !atLeastProficient(c.status)) return { label: "In another goal", badge: "soft", title: `The same concept as "${c.sameAs.title}" in "${c.sameAs.goalStatement}": studied there, and proficient here when it is there` };
  if (c.optional && !atLeastProficient(c.status)) return { label: "Optional", badge: "muted", title: "Beyond your target since you lowered it. Study it any time; it's not required." };
  if (atLeastProficient(c.status)) return levelLabel(c);
  if (c.status === "locked" && c.gatedBy) return { label: `After checkpoint: ${c.gatedBy}`, badge: "muted", title: `Pass the "${c.gatedBy}" checkpoint first (strict mode)` };
  if (c.id === next?.id) return { label: "Up next", badge: "accent" };
  if (c.status === "in_progress") return { label: "In progress", badge: "soft" };
  if (c.status === "ready") return null;
  const waiting = c.prereqs.map((id) => byId.get(id)).filter((p): p is ConceptView => !!p && !atLeastProficient(p.status));
  const after = waiting.length ? `After: ${waiting[0]!.title}${waiting.length > 1 ? ` +${waiting.length - 1}` : ""}` : "Not yet";
  const title = waiting.length ? `Comes after ${waiting.map((p) => p.title).join(", ")}` : undefined;
  return mode === "relaxed" ? { label: "Not yet", badge: "muted", ...(title ? { title } : {}) } : { label: after, badge: "muted", ...(title ? { title } : {}) };
}

/** A concept is proficient when the work on it reaches this (and there is enough of it to be sure, or its check is passed). */
export const MASTERED_AT = 80;

/**
 * What has been done on a concept, in a line: for one that isn't proficient yet, lessons finished and
 * what is left to proficient (GI2), or the work so far against what proficiency takes; for a proficient
 * one, what is left to master it. Null when there is nothing to show (not started, or mastered, where
 * the label says it all).
 */
export function conceptProgress(c: ConceptView): { text: string; percent: number | null } | null {
  // Studied in another goal (D93): where it stands there, since that is where it stands here.
  if (c.sameAs && !atLeastProficient(c.status)) {
    const where = `Studied in "${c.sameAs.goalStatement.length > 46 ? `${c.sameAs.goalStatement.slice(0, 45)}…` : c.sameAs.goalStatement}"`;
    return c.mastery.estimate === null ? { text: `${where}: not started there yet`, percent: null } : { text: `${where}: ${standing(c.mastery.estimate, false)}`, percent: Math.round(c.mastery.estimate * 100) };
  }
  // Proficient: what is left to master it (GI2).
  if (c.status === "proficient" && !c.subgoal) return toMaster(c);
  if (atLeastProficient(c.status) || c.subgoal || (!c.lessons && !c.mastery.evidenceCount)) return null;
  const percent = c.mastery.estimate === null ? null : Math.round(c.mastery.estimate * 100);
  const lessons = c.lessons ? `${c.lessons} lesson${c.lessons === 1 ? "" : "s"} done` : null;
  if (percent === null) return lessons ? { text: lessons, percent } : null;
  // What is left to proficient, said for this concept (GI2).
  const next = c.nextStep?.to === "proficient" ? nextStepText(c.nextStep) : null;
  if (next) return { text: lessons ? `${lessons} · ${next}` : next, percent };
  // Graded work without a lesson: practice, or a question of a check.
  return { text: `${lessons ? `${lessons} · your work so far` : "Your graded work so far"}: ${standing(c.mastery.estimate!, false)}`, percent };
}

/** A proficient concept's line: what is left to master it, or nothing to show. */
function toMaster(c: ConceptView): { text: string; percent: null } | null {
  const text = c.nextStep?.to === "mastered" ? nextStepText(c.nextStep) : null;
  return text ? { text, percent: null } : null;
}

/**
 * Where work on a concept stands against what proficiency takes, in a few words: "71% (80% for proficient)".
 * At the mark without being proficient means there isn't yet enough graded work to be sure of it.
 */
export function standing(estimate: number, proficient: boolean): string {
  const percent = Math.round(estimate * 100);
  if (proficient) return `${percent}%, proficient`;
  return estimate * 100 >= MASTERED_AT ? `${percent}%, on too little graded work to count as proficient yet` : `${percent}% (${MASTERED_AT}% for proficient)`;
}
