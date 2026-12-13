import * as api from "../api.ts";
import type { AppActions } from "./actions.ts";
import { ASKED_PLAN, forget, forgetSessionJob, remembered, rememberedSessionJob, type AskedPlan } from "./asked.ts";
import type { AppState } from "./state.ts";

export async function openGoal(app: AppState, slug: string) {
  const g = await api.getGoal(slug);
  app.setGoal(g);
  // A "draft is ready" note for this goal has done its job.
  app.setJob((j) => (j && j.kind === "plan" && j.slug === slug && j.state === "ready" ? null : j));
  const required = g.concepts.filter((c) => !c.optional);
  const mastered = required.filter((c) => c.status === "mastered").length;
  app.setProgress((p) => ({ ...p, [g.goal.slug]: required.length ? mastered / required.length : 0 }));
  app.setView("goal");
}

/** Resume wherever the person left off. */
export async function load(app: AppState, actions: AppActions, preferSlug?: string) {
  const [s, p, list, who] = await Promise.all([api.getState(), api.getProfile(), api.listGoals(), api.listLearners()]);
  app.setSetup(s);
  app.setProfile(p);
  app.setGoals(list);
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
  // A session the learner asked for before a reload: pick its toast (and Cancel) up again. Once, at start.
  // Only what they asked for: the gateway also prepares the next session ahead on its own, with no toast.
  if (app.resumed.current) return;
  app.resumed.current = true;
  // A roadmap that was being built: the gateway kept building it. Listen again, or say how it ended.
  const plan = remembered<AskedPlan>(ASKED_PLAN);
  if (plan) {
    const build = list.some((g) => g.slug === plan.slug) ? await api.getPlanBuild(plan.slug).catch(() => null) : null;
    if (build) return void actions.runPlan(plan, plan.feedback, null, build);
    forget(ASKED_PLAN);
  }
  const asked = rememberedSessionJob();
  if (!asked) return;
  if (!list.some((g) => g.slug === asked.slug)) return forgetSessionJob();
  const st = await api.getSession(asked.slug).catch(() => null);
  const ready = st?.session?.status === "ready" && st.session.fresh;
  if (st?.preparing || ready) void actions.startSession(asked.slug, asked.statement, asked.concept, asked.context, true);
  else forgetSessionJob();
}
