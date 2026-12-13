/** The goal the page shows, kept for the window's life: a reload stays on it. */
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
