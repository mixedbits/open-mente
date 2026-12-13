import * as api from "../api.ts";
import type { Job } from "../jobs.tsx";
import { progressText } from "../PlanBuilder.tsx";
import type { AppActions } from "./actions.ts";
import { ASKED_PLAN, forget, remember } from "./asked.ts";
import type { AppState } from "./state.ts";

/** The goal a roadmap is built for. */
type PlanGoal = { slug: string; statement: string; kind: string };
/** How a build ended. */
type PlanEnd = { type: "done" } | { type: "cancelled" } | { type: "error"; message: string };

/** Build (or redo) a roadmap in the background: the draft appears on the goal's page when it's done. */
export function buildPlan(actions: AppActions, g: PlanGoal, feedback: string | null, source: string | null): boolean {
  if (actions.busy()) return false;
  void actions.runPlan(g, feedback, source);
  return true;
}

/** What the job toast's buttons do for a roadmap being built. */
function planJobActions(actions: AppActions, g: PlanGoal, feedback: string | null, source: string | null, ctrl: AbortController) {
  return {
    open: () => void actions.openGoal(g.slug).catch(() => actions.load()),
    retry: () => void actions.buildPlan(g, feedback, source),
    // The gateway owns the build: tell it to stop (nothing is saved), and stop listening.
    cancel: () => {
      forget(ASKED_PLAN);
      void api.cancelPlan(g.slug).catch(() => {});
      ctrl.abort();
    },
  };
}

/** Why a build failed, with its first problems when the gateway named some. */
const says = (e: { message: string; problems?: string[] }) => (e.problems?.length ? `${e.message} (${e.problems.slice(0, 2).join("; ")})` : e.message);

/** The build ended: say so on the toast, or show the draft when its goal is the page shown. */
function finishPlan(app: AppState, actions: AppActions, g: PlanGoal, running: Job, end: PlanEnd) {
  forget(ASKED_PLAN);
  if (end.type === "cancelled") return app.setJob(null);
  if (end.type === "error") return app.setJob({ ...running, state: "failed", message: end.message });
  // Looking at that goal already: show the draft right away, and there's nothing to announce.
  if (app.goalRef.current?.goal.slug === g.slug && app.viewRef.current === "goal") {
    app.setJob(null);
    void actions.openGoal(g.slug).catch(() => actions.load());
  } else {
    app.setJob({ ...running, state: "ready" });
    // On another page of the same goal (its settings, say): going back must show the draft, not "Build my roadmap".
    if (app.goalRef.current?.goal.slug === g.slug)
      void api.getGoal(g.slug).then((fresh) => app.goalRef.current?.goal.slug === g.slug && app.setGoal(fresh)).catch(() => {});
  }
}

/** `resume`: after a reload, what the gateway says about the build the learner had asked for. */
export async function runPlan(app: AppState, actions: AppActions, g: PlanGoal, feedback: string | null, source: string | null, resume?: api.PlanBuildStatus) {
  const run = ++app.jobRun.current;
  const mine = () => app.jobRun.current === run;
  const ctrl = new AbortController();
  app.jobActions.current = planJobActions(actions, g, feedback, source, ctrl);
  const running: Job = { kind: "plan", slug: g.slug, what: g.statement, state: "running", stage: progressText(resume?.progress ?? null), message: null, nudge: false };
  const finish = (end: PlanEnd) => finishPlan(app, actions, g, running, end);
  // It ended while the page was away: say how.
  if (resume && !resume.building) {
    if (resume.last?.state === "done") return finish({ type: "done" });
    if (resume.last?.state === "cancelled") return finish({ type: "cancelled" });
    if (resume.last?.state === "failed") return finish({ type: "error", message: says(resume.last) });
    return finish({ type: "error", message: "The build was interrupted before it finished, so nothing was saved." });
  }
  app.setJob(running);
  try {
    if (!resume && source && source.trim().length >= 20) await api.setSource(g.slug, g.kind === "exam" ? "exam_spec" : "syllabus", source.trim());
    if (!mine()) return;
    remember(ASKED_PLAN, { slug: g.slug, statement: g.statement, kind: g.kind, feedback });
    // The stream can drop while the gateway keeps building: ask where it stands and listen again.
    for (let attempt = 0; ; attempt++) {
      let end: PlanEnd | null = null;
      let dropped: Error | null = null;
      try {
        await api.generatePlan(
          g.slug,
          feedback,
          (e) => {
            if (!mine()) return;
            if (e.type === "progress") app.setJob((j) => (j ? { ...j, stage: progressText(e.progress) } : j));
            else if (e.type === "error") end = { type: "error", message: says(e) };
            else end = { type: e.type };
          },
          ctrl.signal,
          // Back from a reload or a dropped stream: listen only, so a build is never paid for twice.
          !!resume || attempt > 0,
        );
      } catch (err) {
        if ((err as Error).name === "AbortError" || err instanceof api.ApiError) throw err;
        dropped = err as Error;
      }
      if (!mine()) return;
      if (end) return finish(end);
      if (attempt < 3) {
        // Give a gateway that is briefly out of reach a moment before listening again.
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        if (!mine()) return;
        continue;
      }
      return finish({ type: "error", message: dropped?.message ?? "Lost touch with the build." });
    }
  } catch (err) {
    if (!mine()) return;
    forget(ASKED_PLAN);
    if ((err as Error).name === "AbortError") app.setJob(null);
    else app.setJob({ ...running, state: "failed", message: (err as Error).message });
  }
}
