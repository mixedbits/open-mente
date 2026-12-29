import * as api from "../api.ts";
import type { AppActions } from "./actions.ts";
import type { AppState } from "./state.ts";

export async function openGoal(app: AppState, slug: string, target?: { conceptId?: string | null; assignmentId?: number | null } | null) {
  const g = await api.getGoal(slug);
  app.setGoal(g);
  app.setOpenTarget(target ? { slug, ...target } : null);
  const required = g.concepts.filter((c) => !c.optional);
  const done = required.filter((c) => api.atLeastProficient(c.status)).length;
  app.setProgress((p) => ({ ...p, [g.goal.slug]: required.length ? done / required.length : 0 }));
  app.setView("goal");
}

/** Resume wherever the person left off. */
export async function load(app: AppState, actions: AppActions, preferSlug?: string) {
  const [s, p, list, who] = await Promise.all([api.getState(), api.getProfile(), api.listGoals(), api.listLearners()]);
  app.setSetup(s);
  app.setProfile(p);
  app.setGoals(list);
  // Every goal's bar in the sidebar, not only the ones opened since.
  app.setProgress(Object.fromEntries(list.map((g) => [g.slug, g.progress])));
  app.setLearners(who);
  api.getBudget().then(app.setBudget).catch(() => app.setBudget(null));
  if (!s.configured) return app.setView("welcome");
  if (!p) return app.setView("profile");
  const target = list.find((g) => g.slug === preferSlug);
  if (list.length === 0) {
    // (A learner with no goal yet: nothing of another learner's stays on the page.)
    app.setGoal(null);
    return app.setView("goal-new");
  }
  // Opening the app (or another learner) starts at Home (HM1); coming back from somewhere in a goal returns to it.
  if (target) await actions.openGoal(target.slug);
  else {
    // (Another learner's goal stays out of reach: a Cancel elsewhere would otherwise show it.)
    app.setGoal(null);
    app.setView("home");
  }
  // (What was being built before a reload needs nothing here: it is in the queue, which the gateway keeps.)
}
