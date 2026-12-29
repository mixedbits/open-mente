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

/** The class of a goal the learner chose for a local day, when it can be taught then (CAL3). */
export function chosenConceptForGoalOnDay(store: Store, goalId: string, date: string): ConceptView | null {
  const id = store.chosenConceptOn(goalId, date);
  if (!id) return null;
  const c = store.concepts(goalId).find((x) => x.id === id);
  if (!c || c.optional || c.subgoal || c.big || c.sameAs || atLeastProficient(c.status) || c.status === "locked") return null;
  return c;
}
