import { describe, expect, it } from "vitest";
import type { SessionView } from "../api.ts";
import { currentLessonServes } from "./study.ts";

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

  it("is when one is under way, whatever it is about: its page asks before switching", () => {
    expect(currentLessonServes(lesson("active", "bonds"), atoms, "with a focus")).toBe(true);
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
