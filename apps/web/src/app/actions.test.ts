import { describe, expect, it } from "vitest";
import type { QueueItem } from "../api.ts";
import { appActions } from "./actions.ts";
import type { AppState } from "./state.ts";

/** How often the lesson page is opened anew when this item is opened with the goal "bio" on screen. */
function reopenedBy(item: Partial<QueueItem>): number {
  let reopened = 0;
  const nothing = () => {};
  const app = {
    goalRef: { current: { goal: { slug: "bio" } } },
    setReopened: () => reopened++,
    dismissQueued: nothing, setStudyConcept: nothing, setSessionContext: nothing, setView: nothing, readQueue: async () => {},
    // (Another goal is read first: not here.)
    setGoal: nothing, setGoals: nothing, setLoadError: nothing,
  } as unknown as AppState;
  const actions = appActions(app);
  actions.openSession = async () => {};
  actions.startQueued({ id: "q", goalSlug: "bio", conceptId: "atoms", conceptTitle: "Atoms", context: null, state: "ready", ...item } as QueueItem);
  return reopened;
}

describe("opening what the queue built, from the page of a lesson (RM1)", () => {
  it("opens the page anew for a lesson built again", () => {
    expect(reopenedBy({ kind: "lesson", rebuild: true })).toBe(1);
  });

  it("leaves the page, and what is typed in it, for practice, another lesson, or another goal's", () => {
    expect(reopenedBy({ kind: "practice" })).toBe(0);
    expect(reopenedBy({ kind: "lesson" })).toBe(0);
    expect(reopenedBy({ kind: "lesson", rebuild: true, goalSlug: "calc" })).toBe(0);
  });
});
