import * as api from "../api.ts";
import { prepText } from "../Session.tsx";
import type { AppActions } from "./actions.ts";
import { forgetSessionJob, rememberSessionJob } from "./asked.ts";
import type { AppState } from "./state.ts";

/** A concept the learner chose to study, or null for the roadmap's next one. */
type Concept = { id: string; title: string } | null;

/** Open a goal's session page (for what was asked: a chosen concept and a focus, or the next one). */
export async function openSession(app: AppState, actions: AppActions, slug: string, concept: Concept, context: string | null) {
  try {
    if (app.goalRef.current?.goal.slug !== slug) app.setGoal(await api.getGoal(slug));
  } catch {
    return void actions.load(); // the goal is gone: back to wherever makes sense
  }
  // A "ready" note for this goal has done its job.
  app.setJob((j) => (j && j.kind === "session" && j.slug === slug && j.state !== "running" ? null : j));
  app.setStudyConcept(concept);
  app.setSessionContext(context);
  app.setView("session");
}

/** What the job toast's buttons do for a session being prepared. */
function sessionJobActions(actions: AppActions, slug: string, statement: string, concept: Concept, context: string | null) {
  return {
    open: () => void actions.openSession(slug, concept, context),
    retry: () => void actions.startSession(slug, statement, concept, context),
    cancel: () => {
      forgetSessionJob();
      void api.cancelPreparation(slug).catch(() => {});
    },
  };
}

/** What the preparation says as it goes: its stage on the toast, then how it ended. */
function onPrepareEvent(app: AppState, e: api.PrepareEvent) {
  if (e.type !== "progress") forgetSessionJob();
  if (e.type === "progress") app.setJob((j) => (j ? { ...j, stage: prepText(e.progress) } : j));
  else if (e.type === "done") app.setJob((j) => (j ? { ...j, state: "ready" } : j));
  else if (e.type === "cancelled") app.setJob(null);
  else app.setJob((j) => (j ? { ...j, state: "failed", message: e.message } : j));
}

/**
 * "Start session" / "Study": open the session when one is ready (or under way); otherwise prepare
 * it in the background and say so in the toast, with Cancel, instead of holding the learner on a
 * waiting page.
 */
export async function startSession(app: AppState, actions: AppActions, slug: string, statement: string, concept: Concept, context: string | null, resuming = false) {
  const st = await api.getSession(slug).catch(() => null);
  const cur = st?.session ?? null;
  const usable = !!cur && (cur.status === "active" || (cur.status === "ready" && cur.fresh));
  const matches = usable && (!concept || cur!.blueprint.focus?.conceptId === concept.id) && (!context || cur!.blueprint.context === context);
  // Ready for what was asked, or one is under way (its page asks before switching): go there.
  // Picking a job up after a reload never moves the learner: if it finished meanwhile, the toast says so.
  if (!resuming && (matches || cur?.status === "active")) return actions.openSession(slug, concept, context);
  if (resuming && cur?.status === "active") return forgetSessionJob();
  if (actions.busy()) return;
  const run = ++app.jobRun.current;
  const mine = () => app.jobRun.current === run;
  app.jobActions.current = sessionJobActions(actions, slug, statement, concept, context);
  if (resuming && matches) {
    forgetSessionJob();
    return app.setJob({ kind: "session", slug, what: concept?.title ?? statement, state: "ready", stage: "", message: null, nudge: false });
  }
  // Nothing is being prepared any more (it failed or was cancelled while the app was closed): don't start one unasked.
  if (resuming && !st?.preparing) return forgetSessionJob();
  rememberSessionJob({ slug, statement, concept, context });
  app.setJob({ kind: "session", slug, what: concept?.title ?? statement, state: "running", stage: prepText(null), message: null, nudge: false });
  try {
    await api.prepareSession(
      slug,
      (e) => {
        if (!mine()) return;
        onPrepareEvent(app, e);
      },
      undefined,
      false,
      concept?.id ?? null,
      context,
    );
  } catch (err) {
    if (!mine()) return;
    forgetSessionJob();
    app.setJob((j) => (j ? { ...j, state: "failed", message: (err as Error).message } : j));
  }
}
