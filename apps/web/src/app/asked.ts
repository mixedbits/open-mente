/** What the learner asked to have made in the background, kept across a reload so its toast can come back (D59). */
export interface AskedSession { slug: string; statement: string; concept: { id: string; title: string } | null; context: string | null }
export interface AskedPlan { slug: string; statement: string; kind: string; feedback: string | null }
const ASKED_SESSION = "openmente.preparing";
const SHOWN_GOAL = "openmente.goal";
export function sessionGoal(): string | null {
  try {
    return sessionStorage.getItem(SHOWN_GOAL);
  } catch {
    return null;
  }
}
export function keepSessionGoal(slug: string | null): void {
  try {
    if (slug) sessionStorage.setItem(SHOWN_GOAL, slug);
    else sessionStorage.removeItem(SHOWN_GOAL);
  } catch {
    // no storage: a reload starts at Home
  }
}
export const ASKED_PLAN = "openmente.building";
export function remember(key: string, asked: AskedSession | AskedPlan): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(asked));
  } catch {
    // no storage: the toast just won't come back after a reload
  }
}
export function forget(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // nothing to forget
  }
}
export function remembered<T extends AskedSession | AskedPlan>(key: string): T | null {
  try {
    const a = JSON.parse(sessionStorage.getItem(key) ?? "null") as T | null;
    return a && typeof a.slug === "string" && typeof a.statement === "string" ? a : null;
  } catch {
    return null;
  }
}
export const rememberSessionJob = (a: AskedSession) => remember(ASKED_SESSION, a);
export const forgetSessionJob = () => forget(ASKED_SESSION);
export const rememberedSessionJob = () => remembered<AskedSession>(ASKED_SESSION);
