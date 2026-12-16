import { describe, expect, it } from "vitest";
import type { LessonQueueView, PlanView, QueueItem } from "./api.ts";
import { planStageText } from "./PlanBuilder.tsx";
import { doingText } from "./QueueProgress.tsx";
import { worksheetRequest, worksheetStageText, worksheetTitle } from "./queueItems.ts";
import { aheadOf, buildTimeText, canMove, checkpointItem, checkpointStageText, draftIsOf, durationText, forWhom, isLesson, itemActions, itemProgress, openingText, planBuildStatus, planItem, PUT_BACK_LABEL, queueTitle, showToOpen, takenOutText, waitHint } from "./queueItems.ts";
import { statusOf } from "./usePracticeQueue.ts";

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
    // (A lesson's own practice is one stage of it; practice problems made alone say what the title doesn't.)
    expect(now({ ...of("lesson", "building"), stage: "practice" })).toBe("Making practice problems");
    expect(now({ ...of("practice", "building"), stage: "practice" })).toBe("Writing and checking the problems");
    expect(queueTitle(of("practice", "building"))).not.toContain(now({ ...of("practice", "building"), stage: "practice" }));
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

describe("the page that waits for an item, the same for each kind (QC1)", () => {
  const item = (kind: NonNullable<QueueItem["kind"]>, state: QueueItem["state"], more: Partial<QueueItem> = {}): QueueItem => ({ ...lesson("a"), kind, state, ...more });

  it("says that it goes on in the background and opens by itself, and nothing of its place in the queue", () => {
    const goesOn = "This runs in the background. You can go on to anything else: the note at the bottom of the window follows you and says when";
    expect(waitHint("lesson")).toBe(`${goesOn} it’s ready. Stay here, and the lesson opens by itself.`);
    expect(waitHint("plan")).toBe(`${goesOn} it’s ready. Stay here, and the draft opens by itself.`);
    expect(waitHint("practice")).toBe(`${goesOn} they’re ready. Stay here, and the problems open by themselves.`);
  });

  it("says it is opening what was made, once it is ready", () => {
    expect([openingText("lesson"), openingText("practice"), openingText("plan")]).toEqual(["Opening your lesson", "Opening your practice problems", "Opening your draft"]);
  });

  it("has a ready step for practice problems, as for a lesson and a roadmap, and the queue's line when they failed", () => {
    const ready = item("practice", "ready");
    expect(statusOf(view(ready), ready)).toEqual({ kind: "ready", progress: itemProgress(view(ready), ready) });
    const failed = item("practice", "failed", { message: "The model is out of service.", startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:00:12.000Z" });
    const status = statusOf(view(failed), failed);
    expect(status).toMatchObject({ kind: "failed", progress: { item: failed } });
    // The panel's line: the reason and the time, as in the toast and on the Queue page.
    expect(doingText(itemProgress(view(failed), failed))).toBe("The model is out of service.");
    expect(buildTimeText(failed, Date.now())).toBe("Failed after 0:12");
  });

  it("is titled as the queue titles a failed item of its kind", () => {
    expect((["lesson", "practice", "plan"] as const).map((kind) => queueTitle(item(kind, "failed")))).toEqual(["Your lesson couldn't be built", "Your practice problems couldn't be made", "Your roadmap couldn't be built"]);
  });

  it("says one thing, with one button, when a lesson or practice problems were taken out of the queue", () => {
    expect(takenOutText("lesson")).toEqual({ title: "Your lesson isn’t being built", why: "It was taken out of the queue before it was ready." });
    expect(takenOutText("practice")).toEqual({ title: "Your practice problems aren’t being made", why: "They were taken out of the queue before they were ready." });
    expect(PUT_BACK_LABEL).toBe("Put back in the queue");
  });
});

describe("whom an item is for, and who can open it (QC1)", () => {
  it("names the learner, or says \"you\" when there is no name, in the toast and on the Queue page alike", () => {
    expect(forWhom({ ...lesson("a"), learnerName: "Ana" })).toBe("Ana");
    expect(forWhom(lesson("a"))).toBe("you");
  });

  it("says to show the learner a ready item is for, to open it", () => {
    expect(showToOpen({ ...lesson("a"), learnerName: "Ana" })).toBe("Show Ana to open it.");
    expect(showToOpen(lesson("a"))).toBe("Show that learner to open it.");
  });
});

describe("which way a waiting item can be moved (QC1)", () => {
  const at = (id: string, state: QueueItem["state"]): QueueItem => ({ ...lesson("a"), id, state });
  const arrows = (queue: LessonQueueView, id: string) => {
    const item = queue.items.find((i) => i.id === id)!;
    return { sooner: canMove(queue, item, -1), later: canMove(queue, item, 1) };
  };

  it("is sooner only with a waiting item before it, later only with one after it", () => {
    const queue = view(at("first", "waiting"), at("middle", "waiting"), at("last", "waiting"));
    expect(arrows(queue, "first")).toEqual({ sooner: false, later: true });
    expect(arrows(queue, "middle")).toEqual({ sooner: true, later: true });
    expect(arrows(queue, "last")).toEqual({ sooner: true, later: false });
  });

  it("doesn't count a neighbour that is being built, is ready or has failed: there is no turn to change places with", () => {
    const queue = view(at("done", "ready"), at("now", "building"), at("only", "waiting"), at("broken", "failed"));
    expect(arrows(queue, "only")).toEqual({ sooner: false, later: false });
    // Past what isn't waiting, the nearest waiting item is the one to change places with.
    const apart = view(at("one", "waiting"), at("broken", "failed"), at("two", "waiting"));
    expect(arrows(apart, "one")).toEqual({ sooner: false, later: true });
    expect(arrows(apart, "two")).toEqual({ sooner: true, later: false });
  });

  it("is neither for an item that isn't waiting", () => {
    const queue = view(at("a", "waiting"), at("now", "building"), at("b", "waiting"));
    expect(arrows(queue, "now")).toEqual({ sooner: false, later: false });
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

/** A milestone's checkpoint in the queue (CQ1). */
const checkpoint = (goalSlug: string, state: QueueItem["state"], more: Partial<QueueItem> = {}): QueueItem => ({
  ...lesson(goalSlug),
  id: `checkpoint-${goalSlug}`,
  kind: "checkpoint",
  conceptId: null,
  conceptTitle: null,
  context: "m1",
  milestoneTitle: "Causes",
  state,
  ...more,
});

describe("a milestone's checkpoint among the queue's items (CQ1)", () => {
  it("is found by its goal and milestone, and never taken for a lesson", () => {
    const items = [lesson("a"), checkpoint("a", "waiting"), checkpoint("b", "waiting", { context: "m2" })];
    expect(checkpointItem(items, "a", "m1")?.id).toBe("checkpoint-a");
    expect(checkpointItem(items, "a", "m2")).toBeNull();
    expect(checkpointItem(items, "b", "m2")?.id).toBe("checkpoint-b");
    expect(isLesson(checkpoint("a", "waiting"))).toBe(false);
  });

  it("is named by where it stands, with the same words in the toast, the queue and its page", () => {
    expect(["waiting", "building", "ready", "failed"].map((state) => queueTitle(checkpoint("a", state as QueueItem["state"])))).toEqual([
      "Checkpoint queued",
      "Making your checkpoint",
      "Your checkpoint is ready",
      "Your checkpoint couldn’t be made",
    ]);
    expect(waitHint("checkpoint")).toContain("the checkpoint opens by itself");
    expect(openingText("checkpoint")).toBe("Opening your checkpoint");
    expect(takenOutText("checkpoint").title).toBe("Your checkpoint isn’t being made");
  });

  it("says which concept its questions are being written on, from the progress the item holds", () => {
    const stage = JSON.stringify({ stage: "writing", concept: "Old Regime", done: 0, total: 3 });
    expect(checkpointStageText(stage)).toBe("Writing questions on Old Regime (1 of 3)");
    expect(checkpointStageText(null)).toBe("Choosing what to ask");
    expect(checkpointStageText("not json")).toBe("Choosing what to ask");
    expect(doingText({ item: checkpoint("a", "building", { stage }), ahead: 0, held: false })).toBe("Writing questions on Old Regime (1 of 3)");
    expect(doingText({ item: checkpoint("a", "waiting"), ahead: 2, held: false })).toBe("Waiting its turn: 2 before it");
  });

  it("is timed as made, and can be opened once ready", () => {
    const item = checkpoint("a", "ready", { startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:01:05.000Z", assessmentId: "x" });
    expect(buildTimeText(item, 0)).toBe("Made in 1:05");
    expect(itemActions(item)).toMatchObject({ open: true, retry: false, takeOut: "Remove" });
    expect(itemActions(checkpoint("a", "failed"))).toMatchObject({ retry: true });
  });
});

describe("the starting-point check among the queue's items (PQ2)", () => {
  const start = (goalSlug: string, state: QueueItem["state"]) => checkpoint(goalSlug, state, { id: `start-${goalSlug}`, context: null, milestoneTitle: null });

  it("is the check with no milestone: found apart from the goal's checkpoints", () => {
    const items = [checkpoint("a", "waiting"), start("a", "waiting"), start("b", "ready")];
    expect(checkpointItem(items, "a", null)?.id).toBe("start-a");
    expect(checkpointItem(items, "a", "m1")?.id).toBe("checkpoint-a");
    expect(checkpointItem(items, "b", null)?.id).toBe("start-b");
    expect(isLesson(start("a", "waiting"))).toBe(false);
  });

  it("is named the starting-point check in the toast, the queue and its page", () => {
    expect(["waiting", "building", "ready", "failed"].map((state) => queueTitle(start("a", state as QueueItem["state"])))).toEqual([
      "Starting-point check queued",
      "Making your starting-point check",
      "Your starting-point check is ready",
      "Your starting-point check couldn’t be made",
    ]);
    expect(waitHint("diagnostic")).toContain("the check opens by itself");
    expect(openingText("diagnostic")).toBe("Opening your starting-point check");
    expect(takenOutText("diagnostic").title).toBe("Your starting-point check isn’t being made");
  });
});

describe("a worksheet among the queue's items (WQ1)", () => {
  const sheet = (state: QueueItem["state"], context: string | null = JSON.stringify({ conceptIds: ["c1"], count: 10, title: "Friday review" })): QueueItem =>
    checkpoint("a", state, { id: "sheet-a", kind: "worksheet", context, milestoneTitle: null });

  it("is named by where it stands, in the toast, the queue and the dialog", () => {
    expect(["waiting", "building", "ready", "failed"].map((state) => queueTitle(sheet(state as QueueItem["state"])))).toEqual([
      "Worksheet queued",
      "Making your worksheet",
      "Your worksheet is ready",
      "Your worksheet couldn’t be made",
    ]);
    expect(isLesson(sheet("waiting"))).toBe(false);
  });

  it("is called by the title it was asked for, or by nothing when none was given", () => {
    expect(worksheetTitle(sheet("waiting"))).toBe("Friday review");
    expect(worksheetTitle(sheet("waiting", JSON.stringify({ conceptIds: ["c1"], count: 10, title: null })))).toBeNull();
    expect(worksheetTitle(sheet("waiting", "not json"))).toBeNull();
  });

  it("reads what was asked for, for the cost of making it again", () => {
    expect(worksheetRequest(sheet("failed"))).toEqual({ concepts: 1, count: 10 });
    expect(worksheetRequest(sheet("failed", "not json"))).toBeNull();
  });

  it("says how far the writing is, from the progress its item holds", () => {
    expect(worksheetStageText(JSON.stringify({ stage: "concept", concept: "Limits", done: 0, total: 2 }))).toBe("Writing problems for “Limits” (1 of 2)");
    expect(worksheetStageText(JSON.stringify({ stage: "verifying", concept: "Limits", checked: 3, total: 8 }))).toBe("Checking each answer for “Limits” (3 of 8)");
    expect(worksheetStageText(null)).toBe("Starting");
  });
});
