import * as api from "../api.ts";
import { ASKED_PLAN, forget, forgetSessionJob } from "./asked.ts";
import { load, openGoal } from "./load.ts";
import { buildPlan, runPlan } from "./planJob.ts";
import { openSession, startSession } from "./sessionJob.ts";
import type { AppState } from "./state.ts";

type Concept = { id: string; title: string } | null;
type PlanGoal = { slug: string; statement: string; kind: string };

/** What the app does: each of these is told about in the module it is written in. */
export interface AppActions {
  load: (preferSlug?: string) => Promise<void>;
  openGoal: (slug: string) => Promise<void>;
  openSession: (slug: string, concept: Concept, context: string | null) => Promise<void>;
  startSession: (slug: string, statement: string, concept: Concept, context: string | null, resuming?: boolean) => Promise<void>;
  buildPlan: (g: PlanGoal, feedback: string | null, source: string | null) => boolean;
  runPlan: (g: PlanGoal, feedback: string | null, source: string | null, resume?: api.PlanBuildStatus) => Promise<void>;
  busy: () => boolean;
  readLesson: (id: string, back: "goal" | "notebooks") => void;
  startQueued: (item: api.QueueItem) => void;
  showLearner: (id: string) => void;
}

/** Something is running: say "one at a time" on its toast instead of starting another. */
function busy(app: AppState): boolean {
  if (app.jobRef.current?.state !== "running") return false;
  app.setJob((j) => (j ? { ...j, nudge: true } : j));
  return true;
}

/** Read a finished lesson again (LS1), with the page to go back to. */
function readLesson(app: AppState, id: string, back: "goal" | "notebooks"): void {
  app.setPastLesson({ id, back });
  app.setView("past-lesson");
}

// Started (from the toast or the Queue page): the toast is done with it; the queue lets it go once it opens.
function startQueued(app: AppState, actions: AppActions, item: api.QueueItem): void {
  app.dismissQueued(item);
  void actions.openSession(item.goalSlug, { id: item.conceptId, title: item.conceptTitle }, item.context).finally(() => void app.readQueue());
}

/** Show another learner's goals, standing and notebooks. */
function showLearner(app: AppState, actions: AppActions, id: string): void {
  // What was being prepared or built belongs to the learner being left: its toast would open their goal on the next learner's page.
  app.jobRun.current++;
  app.setJob(null);
  forgetSessionJob();
  forget(ASKED_PLAN);
  void api.showLearner(id).then(() => actions.load()).catch(() => app.setLoadError(true));
}

/** The app's actions for one render: they call each other through `actions`, and change what `app` holds. */
export function appActions(app: AppState): AppActions {
  const actions: AppActions = {
    load: (preferSlug) => load(app, actions, preferSlug),
    openGoal: (slug) => openGoal(app, slug),
    openSession: (slug, concept, context) => openSession(app, actions, slug, concept, context),
    startSession: (slug, statement, concept, context, resuming) => startSession(app, actions, slug, statement, concept, context, resuming),
    buildPlan: (g, feedback, source) => buildPlan(actions, g, feedback, source),
    runPlan: (g, feedback, source, resume) => runPlan(app, actions, g, feedback, source, resume),
    busy: () => busy(app),
    readLesson: (id, back) => readLesson(app, id, back),
    startQueued: (item) => startQueued(app, actions, item),
    showLearner: (id) => showLearner(app, actions, id),
  };
  return actions;
}
