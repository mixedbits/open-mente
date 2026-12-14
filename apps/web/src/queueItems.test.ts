import { describe, expect, it } from "vitest";
import type { LessonQueueView, PlanView, QueueItem } from "./api.ts";
import { planStageText } from "./PlanBuilder.tsx";
import { doingText } from "./QueueProgress.tsx";
import { aheadOf, buildTimeText, draftIsOf, durationText, isLesson, itemActions, itemProgress, planBuildStatus, planItem } from "./queueItems.ts";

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
    expect(durationText(0)).toBe("0:00");
    expect(durationText(48_000)).toBe("0:48");
    expect(durationText(59_999)).toBe("0:59");
  });

  it("is minutes and seconds from a minute on, the seconds in two digits", () => {
    expect(durationText(60_000)).toBe("1:00");
    expect(durationText(65_000)).toBe("1:05");
    expect(durationText(102_400)).toBe("1:42");
    expect(durationText(59 * 60_000 + 59_000)).toBe("59:59");
  });

  it("is hours and minutes from an hour on", () => {
    expect(durationText(3_600_000)).toBe("1:00:00");
    expect(durationText(3_600_000 + 2 * 60_000 + 30_000)).toBe("1:02:30");
  });

  it("is never negative", () => {
    expect(durationText(-5_000)).toBe("0:00");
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
    expect(buildTimeText(timed("building", null), startedMs + 65_000)).toBe("1:05");
    expect(buildTimeText(timed("building", null, { kind: "practice" }), startedMs + 7_000)).toBe("0:07");
    expect(buildTimeText(roadmap("a", "building", { startedAt: STARTED, endedAt: null }), startedMs + 3_000)).toBe("0:03");
  });

  it("shows no negative time when the page's clock is behind the start", () => {
    expect(buildTimeText(timed("building", null), startedMs - 4_000)).toBe("0:00");
  });

  it("says how long it took once it is ready: a lesson and a roadmap were built, practice problems made", () => {
    const now = startedMs + 999_000;
    expect(buildTimeText(timed("ready", 102), now)).toBe("Built in 1:42");
    expect(buildTimeText(timed("ready", 48, { kind: "practice" }), now)).toBe("Made in 0:48");
    expect(buildTimeText(roadmap("a", "ready", { startedAt: STARTED, endedAt: after(200) }), now)).toBe("Built in 3:20");
  });

  it("says how long it ran before it failed", () => {
    expect(buildTimeText(timed("failed", 12), startedMs + 999_000)).toBe("Failed after 0:12");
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

describe("the same for a lesson, practice problems and a roadmap (QD1)", () => {
  const STATES: QueueItem["state"][] = ["waiting", "building", "ready", "failed"];
  const of = (kind: NonNullable<QueueItem["kind"]>, state: QueueItem["state"], id = `${kind}-${state}`): QueueItem => {
    if (kind === "plan") return { ...roadmap("a", state), id };
    return { ...lesson("a"), id, kind, state };
  };
  const KINDS: NonNullable<QueueItem["kind"]>[] = ["lesson", "practice", "plan"];

  it("offers the same actions in each state, whatever the item is", () => {
    for (const kind of KINDS) {
      expect(STATES.map((state) => itemActions(of(kind, state)))).toEqual([
        { open: false, retry: false, move: true, takeOut: "Cancel" },
        { open: false, retry: false, move: false, takeOut: "Cancel" },
        { open: true, retry: false, move: false, takeOut: "Remove" },
        { open: false, retry: true, move: false, takeOut: "Remove" },
      ]);
    }
  });

  it("counts what is built before a waiting item the same way, whatever it is", () => {
    for (const kind of KINDS) {
      const waiting = of(kind, "waiting");
      const queue = view(of("lesson", "ready", "done"), of("lesson", "building", "now"), of("practice", "waiting", "before"), waiting, of("plan", "waiting", "after"));
      expect(aheadOf(queue, waiting)).toBe(2);
      expect(doingText(itemProgress(queue, waiting))).toBe("Waiting its turn: 2 before it");
      expect(doingText(itemProgress(view(waiting), waiting))).toBe("Next in the queue");
      // Being built, nothing is before it.
      expect(aheadOf(view(of("lesson", "waiting", "other"), of(kind, "building")), of(kind, "building"))).toBe(0);
    }
  });

  it("says what each is doing while it is built, without the dots the line adds itself", () => {
    const now = (item: QueueItem) => doingText({ item, ahead: 0, held: false });
    expect(now({ ...of("lesson", "building"), stage: "lesson" })).toBe("Writing the explanation");
    expect(now({ ...of("lesson", "building"), stage: "planning" })).toBe("Choosing what to cover");
    expect(now({ ...of("practice", "building"), stage: "practice" })).toBe("Making practice problems");
    expect(now({ ...of("plan", "building"), stage: '{"stage":"checking"}' })).toBe("Checking the plan");
  });

  it("says why it failed; says nothing of its own once it is ready; says the queue is paused while it is, for an item that waits", () => {
    for (const kind of KINDS) {
      expect(doingText({ item: { ...of(kind, "failed"), message: "The model is out of service." }, ahead: 0, held: true })).toBe("The model is out of service.");
      expect(doingText({ item: of(kind, "ready"), ahead: 0, held: true })).toBeNull();
      expect(doingText({ item: of(kind, "waiting"), ahead: 1, held: true })).toBe("Paused while you change models");
      // What is being built goes on while models are changed: it says what it is doing, as when nothing is paused.
      expect(doingText({ item: of(kind, "building"), ahead: 0, held: true })).toBe(doingText({ item: of(kind, "building"), ahead: 0, held: false }));
    }
  });
});

describe("what the queue's line does with what it can't read (QD1)", () => {
  const building = (extra: Partial<QueueItem>): QueueItem => ({
    id: "a",
    goalSlug: "g",
    goalStatement: "G",
    learnerId: "l",
    learnerName: null,
    conceptId: "c",
    conceptTitle: "C",
    context: null,
    state: "building",
    stage: null,
    message: null,
    ...extra,
  });

  it("says only that a roadmap is under way when its stage is one this page doesn't know", () => {
    expect(planStageText(JSON.stringify({ stage: "a-new-stage" }))).toBe("Starting…");
    expect(planStageText("{}")).toBe("Starting…");
    expect(planStageText("not json")).toBe("Starting…");
  });

  it("shows no time when a start or an end can't be read as a date", () => {
    expect(buildTimeText(building({ startedAt: "soon" }), Date.now())).toBeNull();
    expect(buildTimeText(building({ state: "ready", startedAt: "2026-01-01T00:00:00.000Z", endedAt: "later" }), Date.now())).toBeNull();
  });

  it("says what an item being built is doing while models are changed: only what waits is paused", () => {
    const item = building({ stage: "lesson" });
    expect(doingText({ item, ahead: 0, held: true })).not.toBe("Paused while you change models");
    expect(doingText({ item: building({ state: "waiting" }), ahead: 1, held: true })).toBe("Paused while you change models");
  });
});

