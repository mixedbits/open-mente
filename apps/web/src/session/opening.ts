import type { LessonQueueView, QueueItem, SessionState, SessionView } from "../api.ts";
import { beingPrepared } from "../app/study.ts";
import { isLesson } from "../queueItems.ts";
import { usable } from "./steps.ts";

/** What the lesson page was opened for. */
export interface Asked {
  slug: string;
  /** The concept chosen ("Study"), or null for the goal's next lesson. */
  conceptId: string | null;
  /** The focus typed before starting (H1), if any. */
  context: string | null;
  /** Opened to show a note's passage (NB6b). */
  forNote: boolean;
}

/**
 * What the lesson page does when it is opened, or asked to try again (QL1). It never has a lesson written itself:
 * - `show`: the goal's lesson is the one asked for. `focusNotApplied`: a focus was typed, but a lesson is under way.
 * - `gone`: opened for a note whose lesson is finished: nothing is put in its place.
 * - `take`: a lesson that is built, or being prepared outside the queue, is taken as it is, or there is nothing new
 *   to teach and the session is reviews alone. The gateway is asked for it; no lesson is written for this.
 * - `build`: the lesson has to be written: it goes through the queue, at its front, and the page follows its item.
 */
export type Opening =
  | { kind: "show"; session: SessionView; focusNotApplied: boolean }
  | { kind: "gone" }
  | { kind: "take"; conceptId: string | null; context: string | null }
  | { kind: "build"; conceptId: string; context: string | null };

/** The lesson wanted: a concept, and the focus it is to have. */
interface Wanted {
  conceptId: string;
  context: string | null;
}

/** The queue's lesson on this concept, with this focus, that is built and waits to be started. */
function readyLesson(queue: LessonQueueView, slug: string, conceptId: string, context: string | null): QueueItem | undefined {
  return queue.items.find((i) => isLesson(i) && i.goalSlug === slug && i.conceptId === conceptId && (i.context ?? null) === context && i.state === "ready");
}

/** The lesson to get when the goal's own doesn't serve; null when there is nothing new to teach (reviews alone). */
function wanted(state: SessionState, asked: Asked): Wanted | null {
  if (asked.conceptId) return { conceptId: asked.conceptId, context: asked.context };
  let conceptId = state.next?.id ?? null;
  let context = asked.context;
  // The goal's lesson went out of date: what the learner asked of it (the concept chosen, the focus typed) is kept.
  const stale = state.session?.status === "ready" && !state.session.fresh ? state.session.blueprint : null;
  if (stale && !context) {
    context = stale.context ?? null;
    if (stale.chosen && stale.focus) conceptId = stale.focus.conceptId;
  }
  if (!conceptId) return null;
  return { conceptId, context };
}

/** Is a lesson for what is wanted built already: set aside when another was opened (PK1), or ready in the queue? */
function builtAlready(state: SessionState, queue: LessonQueueView, slug: string, want: Wanted): boolean {
  // (One set aside is gone back to whatever its focus, when none is asked for.)
  if (!want.context && state.parked.some((p) => p.conceptId === want.conceptId)) return true;
  return !!readyLesson(queue, slug, want.conceptId, want.context);
}

export function lessonOpening(state: SessionState, queue: LessonQueueView, asked: Asked): Opening {
  const { conceptId, context } = asked;
  // A lesson built again (QL1) is ready for the concept asked for: it is the one to open, in place of the one there is.
  if (conceptId && readyLesson(queue, asked.slug, conceptId, context)?.rebuild) return { kind: "take", conceptId, context };

  const current = usable(state.session) ? state.session : null;
  const anotherConcept = !!conceptId && current?.blueprint.focus?.conceptId !== conceptId;
  const anotherFocus = !!context && current?.blueprint.context !== context;
  if (current && !anotherConcept && !anotherFocus) return { kind: "show", session: current, focusNotApplied: false };
  // A new focus alone doesn't interrupt a lesson under way.
  if (current?.status === "active" && !anotherConcept) return { kind: "show", session: current, focusNotApplied: true };
  if (asked.forNote && !conceptId && !context) return { kind: "gone" };

  const want = wanted(state, asked);
  if (!want) return { kind: "take", conceptId: null, context };
  if (beingPrepared(state, { id: want.conceptId }, want.context)) {
    // It is joined when asked for the way it was asked for: by its concept if that was chosen, else as the next lesson.
    const chosen = !!state.session?.blueprint.chosen;
    return { kind: "take", conceptId: chosen ? want.conceptId : null, context: want.context };
  }
  if (builtAlready(state, queue, asked.slug, want)) return { kind: "take", ...want };
  return { kind: "build", ...want };
}

/** Where the lesson the page asked the queue for stands (QL1). */
export type LessonBuildStatus =
  /** In the queue, behind something else. */
  | { kind: "waiting" }
  /** `stage`: what is being written, as the queue item holds it. */
  | { kind: "building"; stage: string | null }
  /** Built: the page takes it off the shelf and shows it. */
  | { kind: "ready"; item: QueueItem }
  | { kind: "failed"; message: string }
  /** Taken out of the queue before it was ready (cancelled from the toast or the Queue page). */
  | { kind: "stopped" };

/** What the page says about the queue item it follows; null when it follows none, or the queue isn't read yet. */
export function lessonBuildStatus(followed: string | null, queue: LessonQueueView | null): LessonBuildStatus | null {
  if (!followed || !queue) return null;
  const item = queue.items.find((i) => i.id === followed);
  if (!item) return { kind: "stopped" };
  if (item.state === "failed") return { kind: "failed", message: item.message ?? "The lesson couldn't be built." };
  if (item.state === "ready") return { kind: "ready", item };
  if (item.state === "building") return { kind: "building", stage: item.stage };
  return { kind: "waiting" };
}
