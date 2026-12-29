import { courseDaysForGoal } from "../calendar/course-days.ts";
import { atLeastProficient } from "../state/mastery.ts";
import type { ConceptView, Learner, Store } from "../state/store.ts";

/** The local calendar day (YYYY-MM-DD) of a moment in a learner's time zone. */
export function localDateOf(profile: Pick<Learner, "timezone">, at: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: profile.timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function addLocalDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Whether a concept can be the day's lesson: not optional, a sub-goal, a big topic, known elsewhere, done or locked. */
function teachable(c: ConceptView | undefined): c is ConceptView {
  return !!c && !c.optional && !c.subgoal && !c.big && !c.sameAs && !atLeastProficient(c.status) && c.status !== "locked";
}

/**
 * The class of a goal offered for a local day: the learner's chosen day (CAL3), else the day its course file gives it
 * (CAL6). A learner's chosen day wins over the course's.
 */
export function chosenConceptForGoalOnDay(store: Store, goalId: string, date: string): ConceptView | null {
  const concepts = store.concepts(goalId);
  const id = store.chosenConceptOn(goalId, date);
  const chosen = id ? concepts.find((x) => x.id === id) : undefined;
  if (teachable(chosen)) return chosen;
  // A class moved by the learner keeps the day the learner chose, not the course's; a chosen day already gone by is
  // let go by the engine (CAL3/CAL6), so its class is offered on its course day again.
  const courseDays = courseDaysForGoal(store, goalId);
  const today = localDateOf(store.learnerOf(goalId), new Date());
  for (const c of concepts) {
    if (courseDays[c.id] !== date) continue;
    const chosenDay = store.chosenDayForConcept(c.id);
    if (chosenDay && chosenDay.date >= today) continue;
    if (teachable(c)) return c;
  }
  return null;
}
