import * as api from "../api.ts";
import { isLesson } from "../queueItems.ts";
import { load, openGoal } from "./load.ts";
import { openSession, startSession } from "./study.ts";
import type { AppState } from "./state.ts";

type Concept = { id: string; title: string } | null;

/** What the app does: each of these is told about in the module it is written in. */
export interface AppActions {
  load: (preferSlug?: string) => Promise<void>;
  openGoal: (slug: string, target?: { conceptId?: string | null; assignmentId?: number | null } | null) => Promise<void>;
  openSession: (slug: string, concept: Concept, context: string | null) => Promise<void>;
  startSession: (slug: string, concept: Concept, context: string | null) => Promise<void>;
  readLesson: (id: string, back: "goal" | "notebooks") => void;
  startQueued: (item: api.QueueItem) => void;
  showLearner: (id: string) => void;
}

/** Read a finished lesson again (LS1), with the page to go back to. */
function readLesson(app: AppState, id: string, back: "goal" | "notebooks"): void {
  app.setPastLesson({ id, back });
  app.setView("past-lesson");
}

// Started (from the toast or the Queue page): the toast is done with it; the queue lets it go once it opens.
function startQueued(app: AppState, actions: AppActions, item: api.QueueItem): void {
  app.dismissQueued(item);
  // A roadmap (QP1) is about no concept: it is opened on its goal's page, which shows the draft and takes the item
  // out of the queue.
  // A check (a checkpoint, CQ1; the starting-point check, PQ2) is opened on its page, with the goal behind it; the item leaves the queue once it is open.
  // A worksheet (WQ1) is opened on its page, with its goal behind it; the item leaves the queue once it is open.
  if (item.kind === "worksheet" && item.worksheetId) {
    const id = item.worksheetId;
    void actions
      .openGoal(item.goalSlug)
      .then(() => {
        app.setWorksheetId(id);
        app.setView("worksheet");
        return api.unqueueLesson(item.id);
      })
      .catch(() => actions.load())
      .finally(() => void app.readQueue());
    return;
  }
  if (item.kind === "checkpoint" && item.assessmentId) {
    const id = item.assessmentId;
    void actions
      .openGoal(item.goalSlug)
      .then(() => {
        app.setAssessment({ id });
        app.setView("assessment");
        return api.unqueueLesson(item.id);
      })
      .catch(() => actions.load())
      .finally(() => void app.readQueue());
    return;
  }
  // A lesson written the other way (FX6): its lesson, at its first step, taught so from now. (Refused once its check is begun: said.)
  if (item.kind === "rewrite" && item.sessionId) {
    const { sessionId, context, conceptId, conceptTitle } = item;
    void api
      .getLessonMode(sessionId)
      .then((mode) => {
        if (!mode.canSwitch) throw new Error("This lesson's check is begun, so it is taught as it was.");
        return api.setStep(sessionId, "learn").catch(() => {});
      })
      .then(() => api.setLessonMode(sessionId, context as "guided" | "written"))
      .then(() => actions.openSession(item.goalSlug, { id: conceptId!, title: conceptTitle! }, null))
      .then(() => app.setReopened((n) => n + 1))
      .catch((e: Error) => app.setStudyError(e.message))
      .finally(() => void app.readQueue());
    return;
  }
  if (item.conceptId === null || item.conceptTitle === null) return void actions.openGoal(item.goalSlug).catch(() => actions.load());
  // Started from the lesson it is to replace (RM1): that page is opened anew, for this one. (Not another goal's page,
  // which is there until this goal is read.)
  if (isLesson(item) && item.rebuild && app.goalRef.current?.goal.slug === item.goalSlug) app.setReopened((n) => n + 1);
  void actions.openSession(item.goalSlug, { id: item.conceptId, title: item.conceptTitle }, item.context).finally(() => void app.readQueue());
}

/** Show another learner's goals, standing and notebooks. */
function showLearner(app: AppState, actions: AppActions, id: string): void {
  void api.showLearner(id).then(() => actions.load()).catch(() => app.setLoadError(true));
}

/** The app's actions for one render: they call each other through `actions`, and change what `app` holds. */
export function appActions(app: AppState): AppActions {
  const actions: AppActions = {
    load: (preferSlug) => load(app, actions, preferSlug),
    openGoal: (slug, target) => openGoal(app, slug, target),
    openSession: (slug, concept, context) => openSession(app, actions, slug, concept, context),
    startSession: (slug, concept, context) => startSession(app, actions, slug, concept, context),
    readLesson: (id, back) => readLesson(app, id, back),
    startQueued: (item) => startQueued(app, actions, item),
    showLearner: (id) => showLearner(app, actions, id),
  };
  return actions;
}
