import * as api from "../api.ts";
import { keepReadings } from "../courseDownload.ts";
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
  const anotherConcept = !!concept && session.blueprint.focus?.conceptId !== concept.id;
  // Another concept than the one under way (QL1): its lesson goes through the queue like any other, and the one
  // under way is set aside when that lesson is started (PK1). A new focus alone doesn't interrupt a lesson under way.
  if (session.status === "active") return !anotherConcept;
  if (session.status !== "ready" || !session.fresh) return false;
  if (anotherConcept) return false;
  if (context && session.blueprint.context !== context) return false;
  return true;
}

/**
 * Is the lesson asked for being prepared already, outside the queue (the one the gateway makes ahead of a study
 * time, or after a lesson is finished)? Then it is joined on its page instead of being built a second time.
 */
export function beingPrepared(state: api.SessionState | null, asked: { id: string }, context: string | null): boolean {
  const session = state?.session;
  if (!state?.preparing || session?.status !== "preparing") return false;
  if (session.blueprint.focus?.conceptId !== asked.id) return false;
  if (context && session.blueprint.context !== context) return false;
  return true;
}

/**
 * "Start lesson" / "Study" (QS1): open the lesson when one is ready (or under way) for what was asked; otherwise
 * have it built through the queue, ahead of the lessons that are waiting. The queue's toast says how far it is and
 * offers Start when it is ready: the learner stays where they are. (Only a lesson already being prepared outside the
 * queue takes them to its page, which waits for it.)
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
  if (beingPrepared(state, asked, context)) {
    // Its page joins the preparation when it asks the way that one was asked for: for the concept, if it was
    // chosen ("Study"), else for the next lesson. (Asked the other way, the gateway would start it over.)
    const chosen = !!state?.session?.blueprint.chosen;
    return actions.openSession(slug, chosen ? asked : null, context);
  }
  try {
    // Its course readings are downloaded first (GU4): the lesson is made from them. The goal's page says so meanwhile.
    await keepReadings(slug, asked.id);
    const { item, ...queue } = await api.queueLessonFirst(slug, asked.id, context);
    app.queueChanged(queue);
    // Built already (asked for earlier): it is started, as from its toast.
    if (item.state === "ready") return actions.startQueued(item);
    app.showQueued(item);
  } catch (err) {
    app.setStudyError((err as Error).message);
  }
}
