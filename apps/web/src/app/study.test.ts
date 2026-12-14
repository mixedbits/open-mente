import { describe, expect, it } from "vitest";
import type { SessionState, SessionView } from "../api.ts";
import { beingPrepared, currentLessonServes } from "./study.ts";

/** A goal's current lesson, on a concept, with the focus it was given. */
function lesson(status: SessionView["status"], conceptId: string, context?: string, fresh = true): SessionView {
  return { status, fresh, blueprint: { focus: { conceptId, title: conceptId }, ...(context ? { context } : {}) } } as SessionView;
}
const atoms = { id: "atoms", title: "Atoms" };

describe("whether the goal's current lesson is the one to open (QS1)", () => {
  it("is not when there is none, or it isn't ready: it failed, or went out of date", () => {
    expect(currentLessonServes(null, null, null)).toBe(false);
    expect(currentLessonServes(lesson("failed", "atoms"), null, null)).toBe(false);
    expect(currentLessonServes(lesson("ready", "atoms", undefined, false), null, null)).toBe(false);
  });

  it("is when one is under way, for the next lesson or its own concept: a new focus alone doesn't interrupt it", () => {
    expect(currentLessonServes(lesson("active", "bonds"), null, null)).toBe(true);
    expect(currentLessonServes(lesson("active", "bonds"), null, "with a focus")).toBe(true);
    expect(currentLessonServes(lesson("active", "atoms"), atoms, "with a focus")).toBe(true);
  });

  it("is not when another concept is asked for while one is under way: that lesson goes through the queue (QL1)", () => {
    expect(currentLessonServes(lesson("active", "bonds"), atoms, null)).toBe(false);
    expect(currentLessonServes(lesson("active", "bonds"), atoms, "with a focus")).toBe(false);
  });

  it("is when one is ready for what was asked: any for the next lesson, the concept chosen, the focus given", () => {
    expect(currentLessonServes(lesson("ready", "bonds"), null, null)).toBe(true);
    expect(currentLessonServes(lesson("ready", "atoms"), atoms, null)).toBe(true);
    expect(currentLessonServes(lesson("ready", "bonds"), atoms, null)).toBe(false);
    // A focus left out matches a lesson that was given one; a focus asked for must be the lesson's.
    expect(currentLessonServes(lesson("ready", "atoms", "ions"), atoms, null)).toBe(true);
    expect(currentLessonServes(lesson("ready", "atoms", "ions"), atoms, "ions")).toBe(true);
    expect(currentLessonServes(lesson("ready", "atoms"), atoms, "ions")).toBe(false);
  });
});

describe("whether the lesson asked for is being prepared outside the queue (QS1)", () => {
  const state = (session: SessionView | null, preparing = true) => ({ session, preparing, parked: [], dueCards: [], hasRoadmap: true }) as SessionState;

  it("is when the goal's lesson in the making is on the concept asked for, with the focus asked for", () => {
    expect(beingPrepared(state(lesson("preparing", "atoms")), atoms, null)).toBe(true);
    expect(beingPrepared(state(lesson("preparing", "atoms", "ions")), atoms, null)).toBe(true);
    expect(beingPrepared(state(lesson("preparing", "atoms", "ions")), atoms, "ions")).toBe(true);
  });

  it("is not for another concept or focus, nor when nothing is being prepared", () => {
    expect(beingPrepared(state(lesson("preparing", "bonds")), atoms, null)).toBe(false);
    expect(beingPrepared(state(lesson("preparing", "atoms")), atoms, "ions")).toBe(false);
    expect(beingPrepared(state(lesson("preparing", "atoms"), false), atoms, null)).toBe(false);
    expect(beingPrepared(state(lesson("failed", "atoms")), atoms, null)).toBe(false);
    expect(beingPrepared(state(null), atoms, null)).toBe(false);
    expect(beingPrepared(null, atoms, null)).toBe(false);
  });
});
