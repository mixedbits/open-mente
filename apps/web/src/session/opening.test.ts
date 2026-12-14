import { describe, expect, it } from "vitest";
import type { LessonQueueView, QueueItem, SessionState, SessionView } from "../api.ts";
import { lessonBuildStatus, lessonOpening, type Asked } from "./opening.ts";

/** A goal's lesson on a concept. */
function lesson(status: SessionView["status"], conceptId: string, more: { context?: string; chosen?: boolean; fresh?: boolean } = {}): SessionView {
  const { fresh = true, ...asked } = more;
  return { status, fresh, blueprint: { focus: { conceptId, title: conceptId }, ...asked } } as SessionView;
}
const state = (more: Partial<SessionState> = {}): SessionState => ({ session: null, preparing: false, parked: [], next: { id: "atoms", title: "Atoms" }, dueCards: [], hasRoadmap: true, ...more });
const item = (conceptId: string, itemState: QueueItem["state"], more: Partial<QueueItem> = {}): QueueItem => ({
  id: `q-${conceptId}`,
  goalSlug: "chem",
  goalStatement: "Chemistry",
  learnerId: "l",
  learnerName: null,
  conceptId,
  conceptTitle: conceptId,
  context: null,
  state: itemState,
  stage: null,
  message: null,
  ...more,
});
const queue = (...items: QueueItem[]): LessonQueueView => ({ items, held: false });
const asked = (more: Partial<Asked> = {}): Asked => ({ slug: "chem", conceptId: null, context: null, forNote: false, ...more });

describe("what the lesson page does when it is opened (QL1)", () => {
  it("shows the goal's lesson when it is the one asked for", () => {
    const ready = lesson("ready", "atoms");
    expect(lessonOpening(state({ session: ready }), queue(), asked())).toEqual({ kind: "show", session: ready, focusNotApplied: false });
    expect(lessonOpening(state({ session: ready }), queue(), asked({ conceptId: "atoms" })).kind).toBe("show");
    const focused = lesson("active", "atoms", { context: "ions" });
    expect(lessonOpening(state({ session: focused }), queue(), asked({ conceptId: "atoms", context: "ions" })).kind).toBe("show");
  });

  it("shows a lesson under way when only a new focus was asked for, and says the focus wasn't applied", () => {
    const underWay = lesson("active", "atoms");
    expect(lessonOpening(state({ session: underWay }), queue(), asked({ context: "ions" }))).toEqual({ kind: "show", session: underWay, focusNotApplied: true });
  });

  it("puts nothing in the place of a finished lesson it was opened to show a note in", () => {
    expect(lessonOpening(state(), queue(), asked({ forNote: true }))).toEqual({ kind: "gone" });
  });

  it("has a lesson built through the queue when none serves: none there, out of date, another concept, another focus", () => {
    expect(lessonOpening(state(), queue(), asked())).toEqual({ kind: "build", conceptId: "atoms", context: null });
    expect(lessonOpening(state({ session: lesson("ready", "atoms", { fresh: false }) }), queue(), asked())).toEqual({ kind: "build", conceptId: "atoms", context: null });
    expect(lessonOpening(state({ session: lesson("failed", "atoms") }), queue(), asked())).toEqual({ kind: "build", conceptId: "atoms", context: null });
    // Another concept than the one under way: built through the queue too (the one under way is set aside when it is taken).
    expect(lessonOpening(state({ session: lesson("active", "atoms") }), queue(), asked({ conceptId: "bonds" }))).toEqual({ kind: "build", conceptId: "bonds", context: null });
    expect(lessonOpening(state({ session: lesson("ready", "atoms") }), queue(), asked({ context: "ions" }))).toEqual({ kind: "build", conceptId: "atoms", context: "ions" });
    // One in the queue that isn't built yet is asked for again: the queue answers with that item.
    expect(lessonOpening(state(), queue(item("atoms", "building")), asked()).kind).toBe("build");
    expect(lessonOpening(state(), queue(item("atoms", "failed")), asked()).kind).toBe("build");
  });

  it("keeps what the learner asked of a lesson that went out of date: the concept chosen, the focus typed", () => {
    const chosen = lesson("ready", "bonds", { fresh: false, chosen: true, context: "ions" });
    expect(lessonOpening(state({ session: chosen }), queue(), asked())).toEqual({ kind: "build", conceptId: "bonds", context: "ions" });
    const focused = lesson("ready", "atoms", { fresh: false, context: "ions" });
    expect(lessonOpening(state({ session: focused }), queue(), asked())).toEqual({ kind: "build", conceptId: "atoms", context: "ions" });
    // Chosen, and nothing else is next: still built through the queue, never by the page.
    expect(lessonOpening(state({ session: chosen, next: null }), queue(), asked())).toEqual({ kind: "build", conceptId: "bonds", context: "ions" });
  });

  it("takes a lesson that is built already: ready in the queue, or set aside", () => {
    expect(lessonOpening(state(), queue(item("atoms", "ready")), asked())).toEqual({ kind: "take", conceptId: "atoms", context: null });
    expect(lessonOpening(state({ session: lesson("active", "atoms") }), queue(item("bonds", "ready")), asked({ conceptId: "bonds" }))).toEqual({ kind: "take", conceptId: "bonds", context: null });
    expect(lessonOpening(state({ parked: [{ conceptId: "bonds", status: "active" }] }), queue(), asked({ conceptId: "bonds" }))).toEqual({ kind: "take", conceptId: "bonds", context: null });
    // A queued lesson is the one asked for only with the same focus, and in this goal.
    expect(lessonOpening(state(), queue(item("atoms", "ready", { context: "ions" })), asked()).kind).toBe("build");
    expect(lessonOpening(state(), queue(item("atoms", "ready", { goalSlug: "other" })), asked()).kind).toBe("build");
    // One set aside isn't the lesson with a new focus.
    expect(lessonOpening(state({ parked: [{ conceptId: "atoms", status: "ready" }] }), queue(), asked({ context: "ions" })).kind).toBe("build");
  });

  it("takes a lesson built again in place of the one there is, when its concept is asked for", () => {
    const underWay = state({ session: lesson("active", "atoms") });
    const rebuilt = item("atoms", "ready", { rebuild: true });
    expect(lessonOpening(underWay, queue(rebuilt), asked({ conceptId: "atoms" }))).toEqual({ kind: "take", conceptId: "atoms", context: null });
    // With no concept named, the lesson under way is gone on with.
    expect(lessonOpening(underWay, queue(rebuilt), asked()).kind).toBe("show");
    // Not ready yet, or one only queued: the lesson there is.
    expect(lessonOpening(underWay, queue(item("atoms", "building", { rebuild: true })), asked({ conceptId: "atoms" })).kind).toBe("show");
    expect(lessonOpening(underWay, queue(item("atoms", "ready")), asked({ conceptId: "atoms" })).kind).toBe("show");
  });

  it("joins a lesson being prepared outside the queue, asked for the way it was", () => {
    const ahead = state({ preparing: true, session: lesson("preparing", "atoms") });
    expect(lessonOpening(ahead, queue(), asked())).toEqual({ kind: "take", conceptId: null, context: null });
    expect(lessonOpening(ahead, queue(), asked({ conceptId: "atoms" }))).toEqual({ kind: "take", conceptId: null, context: null });
    const chosen = state({ preparing: true, session: lesson("preparing", "bonds", { chosen: true }) });
    expect(lessonOpening(chosen, queue(), asked({ conceptId: "bonds" }))).toEqual({ kind: "take", conceptId: "bonds", context: null });
    // Another concept than the one being prepared: through the queue, which lets that preparation finish first.
    expect(lessonOpening(ahead, queue(), asked({ conceptId: "bonds" })).kind).toBe("build");
  });

  it("asks the gateway for a session of reviews alone when there is nothing new to teach", () => {
    expect(lessonOpening(state({ next: null }), queue(), asked())).toEqual({ kind: "take", conceptId: null, context: null });
  });
});

describe("where the lesson the page asked the queue for stands (QL1)", () => {
  it("is nothing while the page follows no item, or the queue isn't read", () => {
    expect(lessonBuildStatus(null, queue(item("atoms", "waiting")))).toBeNull();
    expect(lessonBuildStatus("q-atoms", null)).toBeNull();
  });

  it("follows its item: waiting, being built, failed with the reason", () => {
    expect(lessonBuildStatus("q-atoms", queue(item("atoms", "waiting")))).toEqual({ kind: "waiting" });
    expect(lessonBuildStatus("q-atoms", queue(item("atoms", "building", { stage: "lesson" })))).toEqual({ kind: "building", stage: "lesson" });
    expect(lessonBuildStatus("q-atoms", queue(item("atoms", "failed", { message: "The model is out of service." })))).toEqual({ kind: "failed", message: "The model is out of service." });
    expect(lessonBuildStatus("q-atoms", queue(item("atoms", "failed")))).toEqual({ kind: "failed", message: "The lesson couldn't be built." });
  });

  it("is ready, with the item to take, once the lesson is built", () => {
    const built = item("atoms", "ready");
    expect(lessonBuildStatus("q-atoms", queue(item("bonds", "building"), built))).toEqual({ kind: "ready", item: built });
  });

  it("is stopped when the item was taken out of the queue", () => {
    expect(lessonBuildStatus("q-atoms", queue(item("bonds", "waiting")))).toEqual({ kind: "stopped" });
  });
});
