import { describe, expect, it } from "vitest";
import type { LessonQueueView, PlanView, QueueItem } from "./api.ts";
import { planStageText } from "./PlanBuilder.tsx";
import { draftIsOf, isLesson, planBuildStatus, planItem } from "./queueItems.ts";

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
