import { describe, expect, it } from "vitest";
import type { LessonQueueView, PlanView, QueueItem } from "./api.ts";
import { planStageText } from "./PlanBuilder.tsx";
import { buildTimeText, draftIsOf, durationText, isLesson, planBuildStatus, planItem } from "./queueItems.ts";

const QUEUED_AT = "2026-01-01T00:00:10.000Z";
/** A lesson in the queue for a goal. */
const lesson = (goalSlug: string): QueueItem => ({
  id: `lesson-${goalSlug}`,
  goalSlug,
  goalStatement: goalSlug,
  learnerId: "l",
  learnerName: null,
  conceptId: "c",
  conceptTitle: "C",
  context: null,
  state: "waiting",
  stage: null,
  message: null,
  createdAt: QUEUED_AT,
});
/** A goal's roadmap in the queue. */
const roadmap = (goalSlug: string, state: QueueItem["state"], more: Partial<QueueItem> = {}): QueueItem => ({
  ...lesson(goalSlug),
  id: `plan-${goalSlug}`,
  kind: "plan",
  conceptId: null,
  conceptTitle: null,
  state,
  ...more,
});
const view = (...items: QueueItem[]): LessonQueueView => ({ items, held: false });
const draft = (createdAt: string, status: PlanView["status"] = "draft") => ({ id: 1, status, createdAt }) as PlanView;

describe("a goal's roadmap among the queue's items (QP1)", () => {
  it("is found by its goal, and never taken for a lesson", () => {
    const queue = view(lesson("a"), roadmap("b", "waiting"), roadmap("a", "building"));
    expect(planItem(queue, "a")?.id).toBe("plan-a");
    expect(planItem(queue, "c")).toBeNull();
    expect(planItem(null, "a")).toBeNull();
    expect(queue.items.filter(isLesson).map((i) => i.id)).toEqual(["lesson-a"]);
    // An item that says nothing of its kind is a lesson (the queue before there were kinds).
    expect(isLesson(lesson("a"))).toBe(true);
    expect(isLesson({ ...lesson("a"), kind: "practice" })).toBe(false);
  });

  it("tells the goal's page where the build stands", () => {
    expect(planBuildStatus(null)).toBeNull();
    expect(planBuildStatus(roadmap("a", "waiting"))).toEqual({ kind: "waiting" });
    expect(planBuildStatus(roadmap("a", "building", { stage: '{"stage":"checking"}' }))).toEqual({ kind: "building", stage: '{"stage":"checking"}' });
    expect(planBuildStatus(roadmap("a", "ready"))).toEqual({ kind: "ready" });
    expect(planBuildStatus(roadmap("a", "failed", { message: "The model is out of service." }))).toEqual({ kind: "failed", message: "The model is out of service." });
    expect(planBuildStatus(roadmap("a", "failed"))).toEqual({ kind: "failed", message: "Your roadmap couldn't be built." });
  });

  it("says how far the planner is, from the progress the item holds", () => {
    expect(planStageText(null)).toBe("Starting…");
    expect(planStageText('{"stage":"thinking"}')).toBe("Thinking about your goal…");
    expect(planStageText('{"stage":"writing","chars":1200}')).toMatch(/^Writing your roadmap… \(1.200 characters\)$/);
    expect(planStageText("not json")).toBe("Starting…");
  });

  it("knows the draft a ready item built from an earlier one the page still holds", () => {
    const ready = roadmap("a", "ready");
    expect(draftIsOf(ready, null)).toBe(false);
    expect(draftIsOf(ready, draft("2026-01-01T00:00:05.000Z"))).toBe(false);
    expect(draftIsOf(ready, draft("2026-01-01T00:00:30.000Z"))).toBe(true);
    // An approved roadmap isn't a draft to show.
    expect(draftIsOf(ready, draft("2026-01-01T00:00:30.000Z", "approved"))).toBe(false);
  });
});

describe("how long something took, in words (QD1)", () => {
  it("is seconds under a minute", () => {
    expect(durationText(0)).toBe("0 s");
    expect(durationText(48_000)).toBe("48 s");
    expect(durationText(59_999)).toBe("59 s");
  });

  it("is minutes and seconds from a minute on, the seconds in two digits", () => {
    expect(durationText(60_000)).toBe("1 min 00 s");
    expect(durationText(65_000)).toBe("1 min 05 s");
    expect(durationText(102_400)).toBe("1 min 42 s");
    expect(durationText(59 * 60_000 + 59_000)).toBe("59 min 59 s");
  });

  it("is hours and minutes from an hour on", () => {
    expect(durationText(3_600_000)).toBe("1 h 00 min");
    expect(durationText(3_600_000 + 2 * 60_000 + 30_000)).toBe("1 h 02 min");
  });

  it("is never negative", () => {
    expect(durationText(-5_000)).toBe("0 s");
  });
});

describe("what the queue says about an item's build time (QD1)", () => {
  const STARTED = "2026-01-01T00:01:00.000Z";
  const startedMs = Date.parse(STARTED);
  const after = (seconds: number) => new Date(startedMs + seconds * 1000).toISOString();
  const timed = (state: QueueItem["state"], seconds: number | null, more: Partial<QueueItem> = {}): QueueItem => ({
    ...lesson("a"),
    state,
    startedAt: STARTED,
    endedAt: seconds === null ? null : after(seconds),
    ...more,
  });

  it("counts up from the start while it is being built, whatever kind it is", () => {
    expect(buildTimeText(timed("building", null), startedMs + 65_000)).toBe("1 min 05 s");
    expect(buildTimeText(timed("building", null, { kind: "practice" }), startedMs + 7_000)).toBe("7 s");
    expect(buildTimeText(roadmap("a", "building", { startedAt: STARTED, endedAt: null }), startedMs + 3_000)).toBe("3 s");
  });

  it("shows no negative time when the page's clock is behind the start", () => {
    expect(buildTimeText(timed("building", null), startedMs - 4_000)).toBe("0 s");
  });

  it("says how long it took once it is ready: a lesson and a roadmap were built, practice problems made", () => {
    const now = startedMs + 999_000;
    expect(buildTimeText(timed("ready", 102), now)).toBe("Built in 1 min 42 s");
    expect(buildTimeText(timed("ready", 48, { kind: "practice" }), now)).toBe("Made in 48 s");
    expect(buildTimeText(roadmap("a", "ready", { startedAt: STARTED, endedAt: after(200) }), now)).toBe("Built in 3 min 20 s");
  });

  it("says how long it ran before it failed", () => {
    expect(buildTimeText(timed("failed", 12), startedMs + 999_000)).toBe("Failed after 12 s");
  });

  it("says nothing while it waits its turn, or when its times aren't known", () => {
    expect(buildTimeText(lesson("a"), startedMs)).toBeNull();
    expect(buildTimeText(timed("waiting", null, { startedAt: null }), startedMs)).toBeNull();
    expect(buildTimeText(timed("ready", null), startedMs)).toBeNull();
    // It failed before anything was built (it can't be studied any more): there is no build to time.
    expect(buildTimeText(timed("failed", 5, { startedAt: null }), startedMs)).toBeNull();
    expect(buildTimeText({ ...lesson("a"), state: "building" }, startedMs)).toBeNull();
  });
});
