import * as api from "../api.ts";
import type { AppActions } from "./actions.ts";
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
  app.setStudyConcept(concept);
  app.setSessionContext(context);
  app.setView("session");
}

/** Is the goal's current lesson one to open for what was asked: ready and up to date for it, or under way? */
export function currentLessonServes(session: api.SessionState["session"], concept: Concept, context: string | null): boolean {
  if (!session) return false;
  // One under way is opened whatever it is about: its page asks before switching to another.
  if (session.status === "active") return true;
  if (session.status !== "ready" || !session.fresh) return false;
  if (concept && session.blueprint.focus?.conceptId !== concept.id) return false;
  if (context && session.blueprint.context !== context) return false;
  return true;
}

/**
 * "Start lesson" / "Study" (QS1): open the lesson when one is ready (or under way) for what was asked; otherwise
 * have it built through the queue, ahead of the lessons that are waiting. The queue's toast says how far it is and
 * offers Start when it is ready: the learner stays where they are.
 */
export async function startSession(app: AppState, actions: AppActions, slug: string, concept: Concept, context: string | null) {
  app.setStudyError(null);
  const state = await api.getSession(slug).catch(() => null);
  if (currentLessonServes(state?.session ?? null, concept, context)) return actions.openSession(slug, concept, context);
  // With no concept chosen, the lesson is on the one the gateway says is next.
  const asked = concept ?? state?.next ?? null;
  // Nothing new to teach next (reviews only): its page makes that session itself, with no model call.
  if (!asked) return actions.openSession(slug, null, context);
  // A lesson on it was set aside (PK1): gone back to as it is.
  const setAside = !context && !!state?.parked.some((p) => p.conceptId === asked.id);
  if (setAside) return actions.openSession(slug, asked, context);
  try {
    const { item, ...queue } = await api.queueLessonFirst(slug, asked.id, context);
    app.queueChanged(queue);
    // Built already (asked for earlier): it is started, as from its toast.
    if (item.state === "ready") return actions.startQueued(item);
    app.showQueued(item);
  } catch (err) {
    app.setStudyError((err as Error).message);
  }
}
