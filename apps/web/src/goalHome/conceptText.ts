import type { ConceptView } from "../api.ts";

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
  if (c.subgoal && c.status !== "mastered") {
    return c.subgoal.planned
      ? { label: `${c.subgoal.mastered} of ${c.subgoal.total} in ${c.subgoal.shared ? "that goal" : "its roadmap"}`, badge: "soft", title: c.subgoal.shared ? `Covered by your goal "${c.subgoal.statement}"; it's mastered when that goal's roadmap is` : "This topic has its own roadmap; it's mastered when that roadmap is" }
      : { label: "Own roadmap, not planned yet", badge: "soft" };
  }
  if (c.big && c.status !== "mastered") return { label: "Big topic", badge: "soft", title: "A whole subject in itself: it gets its own roadmap when you reach it" };
  if (c.sameAs && c.status !== "mastered") return { label: "In another goal", badge: "soft", title: `The same concept as "${c.sameAs.title}" in "${c.sameAs.goalStatement}": studied there, and mastered here when it is there` };
  if (c.optional && c.status !== "mastered") return { label: "Optional", badge: "muted", title: "Beyond your target since you lowered it. Study it any time; it's not required." };
  if (c.status === "mastered") return c.placed ? { label: "Placed out", badge: "ok", title: "You showed you know this in the starting-point check" } : { label: "Mastered", badge: "ok" };
  if (c.status === "locked" && c.gatedBy) return { label: `After checkpoint: ${c.gatedBy}`, badge: "muted", title: `Pass the "${c.gatedBy}" checkpoint first (strict mode)` };
  if (c.id === next?.id) return { label: "Up next", badge: "accent" };
  if (c.status === "in_progress") return { label: "In progress", badge: "soft" };
  if (c.status === "ready") return null;
  const waiting = c.prereqs.map((id) => byId.get(id)).filter((p): p is ConceptView => !!p && p.status !== "mastered");
  const after = waiting.length ? `After: ${waiting[0]!.title}${waiting.length > 1 ? ` +${waiting.length - 1}` : ""}` : "Not yet";
  const title = waiting.length ? `Comes after ${waiting.map((p) => p.title).join(", ")}` : undefined;
  return mode === "relaxed" ? { label: "Not yet", badge: "muted", ...(title ? { title } : {}) } : { label: after, badge: "muted", ...(title ? { title } : {}) };
}

/** A concept counts as mastered when the work on it reaches this (and there is enough of it to be sure). */
export const MASTERED_AT = 80;

/**
 * What has been done on a concept that isn't mastered yet, in a line: lessons finished and the
 * work so far against what mastery takes. Null when there is nothing to show (not started, or
 * mastered, where the label says it all).
 */
export function conceptProgress(c: ConceptView): { text: string; percent: number | null } | null {
  // Studied in another goal (D93): where it stands there, since that is where it stands here.
  if (c.sameAs && c.status !== "mastered") {
    const where = `Studied in "${c.sameAs.goalStatement.length > 46 ? `${c.sameAs.goalStatement.slice(0, 45)}…` : c.sameAs.goalStatement}"`;
    return c.mastery.estimate === null ? { text: `${where}: not started there yet`, percent: null } : { text: `${where}: ${standing(c.mastery.estimate, false)}`, percent: Math.round(c.mastery.estimate * 100) };
  }
  if (c.status === "mastered" || c.subgoal || (!c.lessons && !c.mastery.evidenceCount)) return null;
  const percent = c.mastery.estimate === null ? null : Math.round(c.mastery.estimate * 100);
  const lessons = c.lessons ? `${c.lessons} lesson${c.lessons === 1 ? "" : "s"} done` : null;
  if (percent === null) return lessons ? { text: lessons, percent } : null;
  // Graded work without a lesson: practice, or a question of a check.
  return { text: `${lessons ? `${lessons} · your work so far` : "Your graded work so far"}: ${standing(c.mastery.estimate!, false)}`, percent };
}

/**
 * Where work on a concept stands against what mastery takes, in a few words: "71% (80% masters it)".
 * At the mark without being mastered means there isn't yet enough graded work to be sure of it.
 */
export function standing(estimate: number, mastered: boolean): string {
  const percent = Math.round(estimate * 100);
  if (mastered) return `${percent}%, mastered`;
  return estimate * 100 >= MASTERED_AT ? `${percent}%, on too little graded work to count as mastered yet` : `${percent}% (${MASTERED_AT}% masters it)`;
}
