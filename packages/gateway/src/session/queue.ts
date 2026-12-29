import { CancelledError, ModelCallError } from "../models/runtime.ts";
import { UNREADABLE_AFTER_EDIT, type ChosenPrompt } from "../models/chosen-prompt.ts";
import { UnreadableReplyError } from "./llm.ts";
import { OutputRecord, withOutput, type OutputCall, type OutputSnapshot } from "../models/output.ts";
import { anyRecordOfSession, latestPlanRecord, type BuildRecord } from "../state/build-records.ts";
import { friendlyModelError } from "../api/setup.ts";
import { planBuildsFor, type BuildEnd, type BuildEvent } from "../planner/builds.ts";
import type { PlanBuilder } from "../planner/run-build.ts";
import type { AssessmentProgress, AssessmentRow } from "../assessment/assessments.ts";
import { StateError, type QueueRow, type QueueState, type Store, type WorksheetRow } from "../state/store.ts";
import type { Blueprint } from "./blueprint.ts";
import type { LessonMode } from "./guided.ts";
import { wantsWay, type PrepareProgress, type SessionAssets, type SessionPreparer } from "./prepare.ts";

/** How long a hold lasts unless the page holding it says again that it still is (it says so every 20 s). */
const HOLD_MS = 60_000;
/** The most lessons the queue holds at once: waiting, being built, built and not started, or failed. */
export const QUEUE_MAX = 5;
/** How long the queue rests after one lesson before it starts building the next. */
const GAP_MS = 5000;

export interface LessonQueueView {
  items: QueueRow[];
  /** Paused while the learner changes models; it goes on when they are done. */
  held: boolean;
}

/** The record kept of a queue item's last build (PX1), if there is one. */
function recordOfItem(store: Store, item: QueueRow): BuildRecord | null {
  if (item.state !== "ready") return null;
  if (item.kind === "lesson" && item.sessionId) return anyRecordOfSession(store.db, item.sessionId);
  // Made during its build, not by a later one outside the queue.
  if (item.kind === "plan") return latestPlanRecord(store.db, item.goalId, item.startedAt, item.endedAt);
  return null;
}

/** A build's record as the queue's Model output shows it: its model calls, each finished, the build over. */
function snapshotOf(record: BuildRecord): OutputSnapshot {
  const calls: OutputCall[] = [];
  for (const step of record.steps) {
    if (step.kind !== "model") continue;
    let state: OutputCall["state"] = "failed";
    if (step.status === "ok") state = "done";
    if (step.status === "cancelled") state = "cancelled";
    calls.push({
      id: calls.length + 1,
      purpose: step.purpose,
      model: step.model,
      startedAt: record.createdAt,
      prompt: { system: step.system, messages: step.messages },
      thinking: "",
      text: step.reply,
      state,
      message: null,
    });
  }
  return { calls, trimmed: false, ended: true };
}

/** Why a build being made can't take the prompt asked for now (PX3). */
const BUILDING_NOW = "A build of this is under way: try again when it's done.";

/** Why a lesson being built can't take the focus asked for now (QF1). */
function focusTooLate(focus: string | null): string {
  const what = focus ? `with the focus "${focus}"` : "with no focus";
  return `A lesson on this is being built ${what} already. Wait for it to be ready, then build it again.`;
}

/**
 * Make a milestone's checkpoint (CQ1), or with no milestone the goal's starting-point check (PQ2): the questions are
 * written and the check opened, reporting its progress. The learner was asked for a pledge, where one is needed, when
 * it was put in the queue. `prompt`: its concepts' prompts from the check it replaces (PX4, **Make a different one**).
 */
export type CheckpointBuilder = (goalId: string, milestoneId: string | null, signal: AbortSignal, onProgress: (p: AssessmentProgress) => void, prompt?: ChosenPrompt | null) => Promise<AssessmentRow>;

/**
 * Make a worksheet (WQ1) from what was asked for (`request`, as JSON): its problems written and proved like practice
 * problems, then kept as one worksheet. Null when it was stopped part-way (nothing is kept then). `prompt`: its
 * concepts' prompts chosen for **Make it again** (PX4).
 */
export type WorksheetBuilder = (goalId: string, request: string, signal: AbortSignal, onProgress: (p: Record<string, unknown>) => void, prompt?: ChosenPrompt | null) => Promise<WorksheetRow | null>;

/** Why a lesson can't be made about this concept now, or null when it can (the checks "Study" makes). */
export type Studyable = (goalId: string, conceptId: string) => string | null;

/**
 * The lesson queue (QU1): lessons the learner asked to have built, built one after another on the gateway,
 * whatever page the app shows and whichever learner it shows. Kept in the database, so it carries on after
 * the app is closed and opened again. Each lesson is built onto the shelf (`SessionPreparer.build`) and waits
 * there until it is started.
 *
 * The only thing that pauses it is changing models: the page holds it while the model settings are open (a hold
 * that lapses on its own if the page goes away), and nothing new starts while it is held. Changing the models
 * cancels the lesson being built (D107): it goes back to wait, and is built with the new models once the hold is
 * let go.
 */
export class LessonQueue {
  readonly #store: Store;
  readonly #preparer: SessionPreparer;
  readonly #studyable: Studyable;
  readonly #buildPlan: PlanBuilder;
  readonly #makeCheckpoint: CheckpointBuilder;
  readonly #makeWorksheet: WorksheetBuilder;
  #running: { id: string; abort: AbortController; why: "models" | "removed" | null } | null = null;
  #heldUntil = 0;
  #wake: ReturnType<typeof setTimeout> | null = null;
  readonly #gapMs: number;
  /** Whether the planner may build ahead right now (BA1: monthly budget not reached). */
  readonly #allowedAhead: () => boolean | Promise<boolean>;
  /** When the queue may ask again to build ahead after it couldn't (budget reached). */
  #aheadPausedUntil = 0;
  /** No lesson starts before this time: the rest after the last one. */
  #restUntil = 0;
  #rest: ReturnType<typeof setTimeout> | null = null;
  #idle: Promise<void> = Promise.resolve();
  #now: () => number;
  /** Stopped for good (`stop`): it starts nothing more, and what it was building no longer writes anything. */
  #stopped = false;
  /** What each item's last build wrote, while the item is in the queue (QO1). In memory only. */
  readonly #outputs = new Map<string, OutputRecord>();

  constructor(store: Store, preparer: SessionPreparer, opts: { studyable: Studyable; buildPlan: PlanBuilder; buildCheckpoint?: CheckpointBuilder; buildWorksheet?: WorksheetBuilder; allowedAhead?: () => boolean | Promise<boolean>; now?: () => number; gapMs?: number }) {
    this.#store = store;
    this.#preparer = preparer;
    this.#studyable = opts.studyable;
    this.#buildPlan = opts.buildPlan;
    this.#makeCheckpoint =
      opts.buildCheckpoint ??
      (async () => {
        throw new StateError("conflict", "Checkpoints can't be made here.");
      });
    this.#makeWorksheet =
      opts.buildWorksheet ??
      (async () => {
        throw new StateError("conflict", "Worksheets can't be made here.");
      });
    this.#now = opts.now ?? Date.now;
    this.#gapMs = opts.gapMs ?? GAP_MS;
    this.#allowedAhead = opts.allowedAhead ?? (() => true);
  }

  /** Pick up where the queue was when the app last stopped. */
  start(): void {
    this.#store.tidyLessonQueue(true);
    this.#kick();
  }

  /**
   * Stop for good (the app is shutting down; a test is done with it): its timers are cleared, what it is building
   * is canceled, and it starts nothing more. An item it was building stays as it is in the database: it is built
   * again when the app next starts.
   */
  stop(): void {
    this.#stopped = true;
    if (this.#wake) clearTimeout(this.#wake);
    this.#wake = null;
    if (this.#rest) clearTimeout(this.#rest);
    this.#rest = null;
    this.#running?.abort.abort();
  }

  view(): LessonQueueView {
    this.#store.tidyLessonQueue();
    const all = this.#store.lessonQueue();
    this.#dropOutputsGone(all);
    // The planner's lessons (BA1) aren't the learner's queue: they show on the calendar, not here.
    return { items: all.filter((q) => !q.auto), held: this.held() };
  }

  /**
   * What the item's last build wrote, call by call (QO1), or null when nothing was kept (it waits its turn, or was
   * built before the app started). Throws when there is no such item.
   */
  output(id: string): OutputRecord | null {
    this.#store.queueItem(id);
    return this.#outputs.get(id) ?? null;
  }

  /**
   * What the record of the item's build says its model calls were sent and wrote (PX1), for when nothing of it is held
   * in memory (the app was started again since it was built). Null when no record was kept: it waits its turn, it
   * failed, or it isn't a lesson or a roadmap.
   */
  keptOutput(id: string): OutputSnapshot | null {
    // Gone from the queue meanwhile: nothing to show (the page is told so, and the stream ends).
    if (!this.#store.queueItemExists(id)) return null;
    const record = recordOfItem(this.#store, this.#store.queueItem(id));
    if (!record) return null;
    return snapshotOf(record);
  }

  /** Lets go of what was kept of items no longer in the queue (they may leave it in many ways). */
  #dropOutputsGone(items: QueueRow[]): void {
    const ids = new Set(items.map((q) => q.id));
    for (const id of [...this.#outputs.keys()]) {
      if (!ids.has(id)) this.#dropOutput(id);
    }
  }

  #dropOutput(id: string): void {
    this.#outputs.get(id)?.end();
    this.#outputs.delete(id);
  }

  held(): boolean {
    return this.#now() < this.#heldUntil;
  }

  /**
   * Have a lesson built. `atFront`: it is wanted now ("Start lesson", "Study": QS1), so it goes ahead of everything
   * that is waiting (what is being built finishes first), and, like practice and a roadmap, it isn't held to the
   * most the queue holds.
   *
   * `rebuild` ("Build it again", QL1): a new lesson is wanted in place of the one there is on the concept (ready,
   * under way or set aside), whatever focus that one was built with; `context` is the focus of the new one (QF1).
   * Only this gets past "a lesson on it is ready already". The lesson there is stays, to be gone on with, until the new one is started (`rebuiltStarted`). One
   * the queue built that was never started is in the queue itself: the new one takes its place at once. `prompt`
   * (PX3): the writer's prompt chosen for it; none, a fresh one.
   */
  add(goalId: string, conceptId: string, context: string | null, atFront = false, rebuild = false, prompt: ChosenPrompt | null = null): QueueRow {
    this.#store.tidyLessonQueue();
    // The same lesson asked for twice is one lesson (one that failed is tried again). It stays where it is, unless
    // it is wanted now and still has to wait: then it goes to the front.
    const allLessons = this.#store.lessonQueue().filter((q) => q.kind === "lesson");
    const lessons = allLessons.filter((q) => !q.auto);
    const onConcept = allLessons.filter((q) => q.goalId === goalId && q.conceptId === conceptId);
    let same = onConcept.find((q) => (q.context ?? null) === context);
    if (rebuild) {
      // One asked for before, that waits, is being built or failed: it is the one built again.
      same = onConcept.find((q) => q.state !== "ready");
      // Being built with another focus: that can't be changed now, so say so rather than drop the one asked for (QF1).
      if (same?.state === "building" && (same.context ?? null) !== context) throw new StateError("conflict", focusTooLate(same.context ?? null));
      // Or with another prompt (PX3): the same.
      if (same?.state === "building") this.#refuseOtherPrompt(same.id, prompt);
      // Built and never started, with any focus: replaced at once (not before a refusal, which leaves it as it was).
      for (const built of onConcept.filter((q) => q.state === "ready")) this.remove(built.id);
      if (same) {
        this.#store.markRebuild(same.id);
        // It takes the focus and the prompt asked for now (none clears them).
        if (same.state !== "building") {
          this.#store.setQueueItemFocus(same.id, context);
          this.#store.setQueueItemPrompt(same.id, prompt);
        }
      }
    }
    if (same && same.state !== "failed") {
      // A lesson the planner built ahead is the learner's now: it shows in their queue and is kept as theirs.
      if (same.auto) {
        if (!atFront && lessons.length >= QUEUE_MAX) throw new StateError("conflict", `The queue holds ${QUEUE_MAX} lessons at most: open or remove one first.`);
        this.#store.setQueueItemAuto(same.id, false);
      }
      if (atFront && same.state === "waiting") this.#store.queueItemToFront(same.id);
      return this.#store.queueItem(same.id);
    }
    // A lesson on it is ready (or under way) already: that one is what to open, unless it is to be built again.
    const already = rebuild ? null : this.#alreadyThere(goalId, conceptId, context);
    if (already) throw new StateError("conflict", already);
    if (same) {
      if (same.auto) {
        if (!atFront && lessons.length >= QUEUE_MAX) throw new StateError("conflict", `The queue holds ${QUEUE_MAX} lessons at most: open or remove one first.`);
        this.#store.setQueueItemAuto(same.id, false);
      }
      if (atFront) this.#store.queueItemToFront(same.id);
      return this.retry(same.id);
    }
    if (!atFront && lessons.length >= QUEUE_MAX) throw new StateError("conflict", `The queue holds ${QUEUE_MAX} lessons at most: open or remove one first.`);
    const row = this.#store.enqueueLesson(goalId, conceptId, context, atFront, rebuild);
    if (rebuild && prompt) this.#store.setQueueItemPrompt(row.id, prompt);
    this.#kick();
    return this.#store.queueItem(row.id);
  }

  /**
   * Have the planner build a lesson ahead for a class (BA1): after anything the learner asked for, and not held to
   * the five. The goal keeps its current lesson; the built lesson waits on the shelf. Null when a lesson for the
   * concept is there already, or the learner already asked for it.
   */
  addAhead(goalId: string, conceptId: string, aheadRebuilt = false, explicit = false): QueueRow | null {
    this.#store.tidyLessonQueue();
    const any = this.#store.lessonQueue().find((q) => q.kind === "lesson" && q.goalId === goalId && q.conceptId === conceptId);
    if (any) {
      if (explicit && any.auto) this.#store.setQueueItemExplicit(any.id, true);
      return any;
    }
    const current = this.#store.currentSession(goalId);
    const bp = current?.blueprint as Blueprint | undefined;
    if (current && (current.status === "active" || current.status === "ready") && bp?.focus?.conceptId === conceptId && this.#preparer.isFresh(current)) return null;
    const shelf = this.#store.shelvedSession(goalId, conceptId, null);
    if (shelf && (shelf.status === "active" || shelf.status === "ready")) return null;
    const row = this.#store.enqueueLesson(goalId, conceptId, null, false, false, { auto: true, aheadRebuilt, explicit });
    this.#kick();
    return this.#store.queueItem(row.id);
  }

  /**
   * Have the practice problems of a lesson under way made (PQ1). It goes ahead of the lessons that are waiting,
   * and doesn't count toward the most the queue holds. Asked for twice, it is one item.
   */
  addPractice(sessionId: string): QueueRow {
    this.#store.tidyLessonQueue();
    // Already in the queue (waiting, being made, or made and not yet taken by the page): that item is the answer.
    const same = this.#store.lessonQueue().find((q) => q.kind === "practice" && q.sessionId === sessionId);
    if (same?.state === "failed") return this.retry(same.id);
    if (same) return same;
    if (!this.#owesPractice(sessionId)) throw new StateError("conflict", "This lesson has no practice problems left to make.");
    const session = this.#store.session(sessionId);
    const focus = (session.blueprint as Blueprint).focus!;
    const row = this.#store.enqueuePractice(session.goalId, focus.conceptId, sessionId);
    this.#kick();
    return row;
  }

  /**
   * Have a lesson, ready or under way, written the other way (FX6): guided by its readings, or for the learner. Like
   * practice, it goes ahead of the lessons that are waiting and doesn't count toward the most the queue holds. Asked
   * for twice, it is one item.
   */
  addRewrite(sessionId: string, mode: LessonMode): QueueRow {
    this.#store.tidyLessonQueue();
    const same = this.#store.lessonQueue().find((q) => q.kind === "rewrite" && q.sessionId === sessionId);
    if (same?.state === "failed") return this.retry(same.id);
    if (same) return same;
    const session = this.#store.session(sessionId);
    if (!wantsWay(session, mode)) throw new StateError("conflict", "This lesson can't be written another way now: its check is begun, or it is there already.");
    const row = this.#store.enqueueRewrite(session.goalId, (session.blueprint as Blueprint).focus!.conceptId, sessionId, mode);
    this.#kick();
    return row;
  }

  /**
   * Have a goal's roadmap built (QP1): `feedback` is what the learner asked to change in the draft there is. Like
   * practice, it goes ahead of the lessons that are waiting and doesn't count toward the most the queue holds.
   * One item per goal: asked for again while it waits or is built, it is that item; one that failed, or whose
   * draft is ready, is replaced by what is asked for now. (The route checks first that the goal can be planned.)
   * `prompt` (PX3): the planner's prompt chosen for it; none, a fresh one. With a prompt chosen, an item waiting takes
   * it and the feedback asked for now, and one being built refuses another prompt.
   */
  addPlan(goalId: string, feedback: string | null, prompt: ChosenPrompt | null = null): QueueRow {
    this.#store.tidyLessonQueue();
    const same = this.#store.lessonQueue().find((q) => q.kind === "plan" && q.goalId === goalId);
    // Being built: a prompt chosen now can't be taken (PX3), and is refused rather than dropped.
    if (same?.state === "building") {
      this.#refuseOtherPrompt(same.id, prompt);
      return same;
    }
    // Waiting: what was asked first stands (QP1), unless a prompt is chosen now or was then: it is built with what
    // is asked for now, prompt and changes (PX3).
    if (same?.state === "waiting") {
      const choosing = prompt !== null || this.#store.queueItemPrompt(same.id) !== null;
      if (!choosing) return same;
      this.#store.setQueueItemFocus(same.id, feedback);
      this.#store.setQueueItemPrompt(same.id, prompt);
      return this.#store.queueItem(same.id);
    }
    if (same) this.#store.dequeueLesson(same.id);
    const row = this.#store.enqueuePlan(goalId, feedback);
    if (prompt) this.#store.setQueueItemPrompt(row.id, prompt);
    this.#kick();
    return this.#store.queueItem(row.id);
  }

  /**
   * Have a milestone's checkpoint made (CQ1), or with no milestone the goal's starting-point check (PQ2). Like
   * practice and a roadmap, it goes ahead of the lessons that are waiting and doesn't count toward the most the queue
   * holds. One item per check: asked for while it waits, is made or is ready, it is that item; one that failed is tried
   * again. (The route checks first that it can be made.)
   */
  addCheckpoint(goalId: string, milestoneId: string | null): QueueRow {
    this.#store.tidyLessonQueue();
    const same = this.#sameCheckpoint(goalId, milestoneId);
    if (same?.state === "failed") return this.retry(same.id);
    if (same) return same;
    const row = this.#store.enqueueCheckpoint(goalId, milestoneId);
    this.#kick();
    return row;
  }

  /**
   * **Make a different one** (PX4): a check not started yet made again, fresh or with the prompts of the one there is
   * (`prompt`). The route checks first that it hasn't been started. The one ready in the queue is let go (it stays open
   * until the new one opens in its place); one waiting takes the prompt asked for now; one being made refuses another.
   */
  addCheckpointAgain(goalId: string, milestoneId: string | null, assessmentId: string, prompt: ChosenPrompt | null): QueueRow {
    this.#store.tidyLessonQueue();
    const same = this.#sameCheckpoint(goalId, milestoneId);
    if (same?.state === "building") {
      this.#refuseOtherPrompt(same.id, prompt);
      return same;
    }
    if (same?.state === "waiting" || same?.state === "failed") {
      this.#store.setQueueItemPrompt(same.id, prompt);
      this.#store.setQueueItemAgainOf(same.id, assessmentId);
      return this.retry(same.id);
    }
    if (same) this.#store.dequeueLesson(same.id);
    const row = this.#store.enqueueCheckpoint(goalId, milestoneId);
    this.#store.setQueueItemAgainOf(row.id, assessmentId);
    if (prompt) this.#store.setQueueItemPrompt(row.id, prompt);
    this.#kick();
    return this.#store.queueItem(row.id);
  }

  #sameCheckpoint(goalId: string, milestoneId: string | null): QueueRow | undefined {
    return this.#store.lessonQueue().find((q) => q.kind === "checkpoint" && q.goalId === goalId && q.context === milestoneId);
  }

  /**
   * Have a worksheet made (WQ1): `request` is what was asked for (its concepts, how many problems, a title, how they
   * are worded), as JSON. Like a check, it goes ahead of the lessons that are waiting and doesn't count toward the most
   * the queue holds. Each request is its own worksheet. (The route checks first that it can be made.)
   */
  addWorksheet(goalId: string, request: string): QueueRow {
    this.#store.tidyLessonQueue();
    const row = this.#store.enqueueWorksheet(goalId, request);
    this.#kick();
    return row;
  }

  /**
   * **Make it again** (PX4): a worksheet's request made again as a new worksheet (the one there is stays), fresh or
   * with its prompts chosen (`prompt`). Asked for again while that worksheet's waits or after it failed, that item
   * takes the prompt asked for now (and is tried again); while it is being made, another prompt is refused.
   */
  addWorksheetAgain(goalId: string, worksheetId: string, request: string, prompt: ChosenPrompt | null): QueueRow {
    this.#store.tidyLessonQueue();
    const same = this.#store.lessonQueue().find((q) => q.kind === "worksheet" && q.againOf === worksheetId && q.state !== "ready");
    if (same?.state === "building") {
      this.#refuseOtherPrompt(same.id, prompt);
      return same;
    }
    if (same) {
      this.#store.setQueueItemPrompt(same.id, prompt);
      return this.retry(same.id);
    }
    const row = this.#store.enqueueWorksheet(goalId, request);
    this.#store.setQueueItemAgainOf(row.id, worksheetId);
    if (prompt) this.#store.setQueueItemPrompt(row.id, prompt);
    this.#kick();
    return this.#store.queueItem(row.id);
  }

  /**
   * A lesson built again was started (QL1): it is the lesson on its concept now. The one it replaces is thrown away
   * (what was answered in it stays counted), and the queue lets go of its item and of any other lesson it holds
   * ready on the concept.
   */
  rebuiltStarted(goalId: string, conceptId: string): void {
    this.#preparer.discardReplaced(goalId, conceptId);
    const ready = this.#store.lessonQueue().filter((q) => q.kind === "lesson" && q.goalId === goalId && q.conceptId === conceptId && q.state === "ready");
    for (const item of ready) this.remove(item.id);
  }

  /** The lesson was finished or thrown away: its practice, and it written the other way (FX6), waiting or being made, are no longer wanted. */
  dropPractice(sessionId: string): void {
    const items = this.#store.lessonQueue().filter((q) => (q.kind === "practice" || q.kind === "rewrite") && q.sessionId === sessionId);
    for (const item of items) this.remove(item.id);
  }

  /** Is this a lesson under way whose practice problems haven't been made yet? */
  #owesPractice(sessionId: string): boolean {
    try {
      const session = this.#store.session(sessionId);
      return session.status === "active" && !!(session.assets as SessionAssets | null)?.practicePending;
    } catch {
      return false;
    }
  }

  /** Why this lesson needn't be built: one on the concept (with this focus) is ready or under way already. */
  #alreadyThere(goalId: string, conceptId: string, context: string | null): string | null {
    // Set aside when another lesson was opened (PK1): its row goes back to it.
    const parked = this.#preparer.parked(goalId).find((p) => (p.blueprint as Blueprint).focus?.conceptId === conceptId && (context === null || ((p.blueprint as Blueprint).context ?? null) === context));
    if (parked) return `A lesson on "${(parked.blueprint as Blueprint).focus!.title}" is ${parked.status === "active" ? "under way" : "ready"} already: ${parked.status === "active" ? "Continue" : "Start"} it.`;
    const current = this.#store.currentSession(goalId);
    const bp = current?.blueprint as Blueprint | undefined;
    const fresh = current?.status === "active" || (current?.status === "ready" && this.#preparer.isFresh(current));
    if (!current || !fresh || bp?.focus?.conceptId !== conceptId || (bp.context ?? null) !== context) return null;
    return `A lesson on "${bp.focus.title}" is ${current.status === "active" ? "under way" : "ready"} already: Start it.`;
  }

  remove(id: string): void {
    this.#store.queueItem(id);
    if (this.#running?.id === id) {
      this.#running.why = "removed";
      this.#running.abort.abort();
    }
    this.#store.dequeueLesson(id);
    this.#dropOutput(id);
  }

  retry(id: string): QueueRow {
    const row = this.#store.queueItem(id);
    if (row.state === "failed") this.#setState(id, "waiting", { message: null, stage: null });
    // A planner's lesson waits behind every lesson the learner asked for, also when it is tried again.
    if (row.auto) this.#store.orderWaitingManualFirst();
    this.#kick();
    return this.#store.queueItem(id);
  }

  move(id: string, by: -1 | 1): void {
    this.#store.queueItem(id);
    this.#store.moveQueueItem(id, by);
  }

  /**
   * Hold the queue while models are being changed (`on`), or let it go. A hold lapses after a minute unless it
   * is said again: a page that went away without letting go doesn't stop the queue for good.
   */
  hold(on: boolean): void {
    this.#heldUntil = on ? this.#now() + HOLD_MS : 0;
    if (this.#wake) clearTimeout(this.#wake);
    this.#wake = null;
    if (on) {
      this.#wake = setTimeout(() => this.#kick(), HOLD_MS + 50);
      this.#wake.unref?.();
    } else this.#kick();
  }

  /** The models were changed: the lesson being built with the old ones is canceled, and waits to be built again. */
  modelsChanged(): void {
    if (this.#running && !this.#running.why) {
      this.#running.why = "models";
      this.#running.abort.abort();
    }
  }

  /** The lesson being built now, if any. */
  building(): QueueRow | null {
    if (!this.#running || this.#running.abort.signal.aborted) return null;
    return this.#store.lessonQueue().find((q) => q.id === this.#running!.id) ?? null;
  }

  /** Resolves once nothing is being built (for tests and shutdown). */
  async settled(): Promise<void> {
    let seen: Promise<void> | null = null;
    while (seen !== this.#idle) {
      seen = this.#idle;
      await seen;
    }
  }

  /** Build the next lesson that is waiting, unless one is being built, the queue is resting or it is held. */
  #kick(): void {
    if (this.#stopped || this.#running || this.held()) return;
    // Never longer than the gap, even if the clock was set back during it.
    const rest = Math.min(this.#restUntil - this.#now(), this.#gapMs);
    if (rest > 0) {
      if (!this.#rest) {
        this.#rest = setTimeout(() => {
          this.#rest = null;
          this.#kick();
        }, rest);
        this.#rest.unref?.();
      }
      return;
    }
    this.#store.tidyLessonQueue();
    const next = this.#store.lessonQueue().find((q) => q.state === "waiting");
    if (!next) return;
    if (next.auto) {
      const wait = this.#aheadPausedUntil - this.#now();
      if (wait > 0) {
        if (!this.#rest) {
          this.#rest = setTimeout(() => {
            this.#rest = null;
            this.#kick();
          }, wait);
          this.#rest.unref?.();
        }
        return;
      }
    }
    const abort = new AbortController();
    this.#running = { id: next.id, abort, why: null };
    // What this build's model calls write is kept from scratch (QO1): an earlier build's goes.
    const output = new OutputRecord();
    this.#dropOutput(next.id);
    this.#outputs.set(next.id, output);
    this.#idle = withOutput(output, () => this.#build(next, abort))
      .catch((err: unknown) => {
        // A build cut short by `stop` may find the database closed under it: there is nothing left to say.
        if (!this.#stopped) throw err;
      })
      .finally(() => {
        output.end();
        if (!this.#stopped) this.#dropOutputsGone(this.#store.lessonQueue());
        this.#running = null;
        this.#restUntil = this.#now() + this.#gapMs;
        this.#kick();
      });
  }

  /**
   * Move an item to a state, keeping the times of its build (QD1). It starts when the item goes to "building" and
   * ends when it is ready or has failed. Back to waiting (the models changed, it is tried again), it has no times:
   * the next attempt is timed from its own start, and the wait for its turn is never counted.
   */
  #setState(id: string, state: QueueState, patch: Partial<{ stage: string | null; message: string | null; sessionId: string | null; assessmentId: string | null; worksheetId: string | null }>): void {
    const now = new Date(this.#now()).toISOString();
    if (state === "building") this.#store.updateQueueItem(id, { ...patch, state, startedAt: now, endedAt: null });
    else if (state === "waiting") this.#store.updateQueueItem(id, { ...patch, state, startedAt: null, endedAt: null });
    else this.#store.updateQueueItem(id, { ...patch, state, endedAt: now });
  }

  /** Is there nothing left to do for this item: it was taken out of the queue, or the queue was stopped? */
  #gone(id: string): boolean {
    return this.#stopped || !this.#store.queueItemExists(id);
  }

  /** What to tell the learner when a model call failed. */
  #failureMessage(err: unknown): string {
    if (err instanceof ModelCallError) return friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model");
    return (err as Error).message;
  }

  /** Make the practice problems of a lesson under way (PQ1). */
  async #buildPractice(item: QueueRow, abort: AbortController): Promise<void> {
    const store = this.#store;
    const sessionId = item.sessionId;
    const gone = () => this.#gone(item.id);
    // The lesson was finished, or its practice made another way, while this waited: nothing to make.
    if (!sessionId || !this.#owesPractice(sessionId)) return void store.dequeueLesson(item.id);

    this.#setState(item.id, "building", { stage: "practice", message: null });
    abort.signal.addEventListener("abort", () => this.#preparer.stopPractice(sessionId));
    try {
      await this.#preparer.practice(sessionId);
      if (!gone()) this.#setState(item.id, "ready", { stage: null });
    } catch (err) {
      if (gone()) return;
      const stopped = err instanceof CancelledError || abort.signal.aborted;
      if (!stopped) return void this.#setState(item.id, "failed", { stage: null, message: this.#failureMessage(err) });
      // Stopped because the models changed: made again with the new ones. Stopped because the lesson ended: dropped.
      if (this.#owesPractice(sessionId)) this.#setState(item.id, "waiting", { stage: null });
      else store.dequeueLesson(item.id);
    }
  }

  /** Write a lesson the other way (FX6), kept beside the one there is until the learner goes to it. */
  async #buildRewrite(item: QueueRow, abort: AbortController): Promise<void> {
    const store = this.#store;
    const mode = item.context as LessonMode;
    const wanted = () => {
      try {
        return !!item.sessionId && wantsWay(store.session(item.sessionId), mode);
      } catch {
        return false;
      }
    };
    // Its check was begun, or it was finished or thrown away, while this waited: nothing to write.
    if (!wanted()) return void store.dequeueLesson(item.id);
    this.#setState(item.id, "building", { stage: "lesson", message: null });
    try {
      await this.#preparer.writeOther(item.sessionId!, mode, abort.signal);
      if (!this.#gone(item.id)) this.#setState(item.id, "ready", { stage: null });
    } catch (err) {
      if (this.#gone(item.id)) return;
      if (!wanted()) return void store.dequeueLesson(item.id);
      // Stopped because the models changed: written again with the new ones.
      if (err instanceof CancelledError || abort.signal.aborted) return void this.#setState(item.id, "waiting", { stage: null });
      this.#setState(item.id, "failed", { stage: null, message: this.#failureMessage(err) });
    }
  }

  /** Why a roadmap couldn't be built, with its first problems when the planner named some. */
  #planFailure(end: Extract<BuildEnd, { type: "error" }>): string {
    if (!end.problems?.length) return end.message;
    return `${end.message} (${end.problems.slice(0, 2).join("; ")})`;
  }

  /**
   * Build a goal's roadmap (QP1). It is the gateway's one build for the goal (`PlanBuilds`): a page can listen to
   * it, POST /plan/cancel stops it, and one already running for the goal is joined instead of starting another.
   */
  async #buildRoadmap(item: QueueRow, abort: AbortController): Promise<void> {
    const store = this.#store;
    const builds = planBuildsFor(store);
    const gone = () => this.#gone(item.id);
    const goal = store.getGoal(item.goalId);
    // A build of it that was just canceled is let finish first, so this never joins a dying one. (That wait isn't
    // build time, QD1: the item is "building" from when its own build can start.)
    if (builds.isStopping(goal.id)) await builds.settled(goal.id);
    this.#setState(item.id, "building", { stage: null, message: null });
    let end = { type: "cancelled" } as BuildEnd;
    const listener = (e: BuildEvent) => {
      if (e.type !== "progress") end = e;
      else if (!gone()) store.updateQueueItem(item.id, { stage: JSON.stringify(e.progress) });
    };
    // Taken out of the queue, or the models changed: the build is stopped, and nothing is saved.
    abort.signal.addEventListener("abort", () => builds.cancel(goal.id));
    // (Stopped already, while the dying build was let finish: nothing is started, and it ends as canceled below.)
    const prompt = store.queueItemPrompt(item.id);
    if (!abort.signal.aborted) await builds.build(goal.id, listener, (signal, onProgress) => this.#buildPlan(goal, item.context, signal, onProgress, prompt));

    if (gone()) return;
    if (end.type === "done") return void this.#setState(item.id, "ready", { stage: null });
    if (end.type === "error") return void this.#setState(item.id, "failed", { stage: null, message: this.#planFailure(end) });
    // Stopped because the models changed: built again with the new ones. Stopped any other way (Cancel): dropped.
    if (this.#running?.why === "models") this.#setState(item.id, "waiting", { stage: null });
    else store.dequeueLesson(item.id);
  }

  /**
   * Make a milestone's checkpoint (CQ1), or the starting-point check when the item names no milestone (PQ2). The
   * questions are written one concept at a time, and the item says which; the check is opened at the end and waits,
   * ready, to be taken.
   */
  async #buildCheckpoint(item: QueueRow, abort: AbortController): Promise<void> {
    const store = this.#store;
    const gone = () => this.#gone(item.id);
    const milestoneId = item.context;
    this.#setState(item.id, "building", { stage: null, message: null });
    try {
      const prompt = store.queueItemPrompt(item.id);
      const made = await this.#makeCheckpoint(item.goalId, milestoneId, abort.signal, (p) => !gone() && store.updateQueueItem(item.id, { stage: JSON.stringify(p) }), prompt);
      if (gone()) {
        // Taken out of the queue just as it was finished: the checkpoint goes with it.
        store.db.run("UPDATE assessments SET status = 'abandoned' WHERE id = ? AND status = 'open'", made.id);
        return;
      }
      this.#setState(item.id, "ready", { stage: null, assessmentId: made.id });
    } catch (err) {
      if (gone()) return;
      if (err instanceof CancelledError || abort.signal.aborted) {
        // Stopped because the models changed: made again with the new ones. Stopped any other way (Cancel): dropped.
        if (this.#running?.why === "models") this.#setState(item.id, "waiting", { stage: null });
        else store.dequeueLesson(item.id);
        return;
      }
      this.#setState(item.id, "failed", { stage: null, message: this.#failureMessage(err) });
    }
  }

  /**
   * Make a worksheet (WQ1). Its problems are written one concept after another, and the item says how far; the
   * worksheet is kept at the end and waits, ready, to be opened.
   */
  async #buildWorksheet(item: QueueRow, abort: AbortController): Promise<void> {
    const store = this.#store;
    const gone = () => this.#gone(item.id);
    this.#setState(item.id, "building", { stage: null, message: null });
    try {
      const prompt = store.queueItemPrompt(item.id);
      const made = await this.#makeWorksheet(item.goalId, item.context ?? "{}", abort.signal, (p) => !gone() && store.updateQueueItem(item.id, { stage: JSON.stringify(p) }), prompt);
      if (gone()) {
        // Taken out of the queue just as it was finished: the worksheet goes with it.
        if (made) store.deleteWorksheet(made.id);
        return;
      }
      if (!made) throw new CancelledError();
      this.#setState(item.id, "ready", { stage: null, worksheetId: made.id });
    } catch (err) {
      if (gone()) return;
      if (err instanceof CancelledError || abort.signal.aborted) {
        // Stopped because the models changed: made again with the new ones. Stopped any other way (Cancel): dropped.
        if (this.#running?.why === "models") this.#setState(item.id, "waiting", { stage: null });
        else store.dequeueLesson(item.id);
        return;
      }
      this.#setState(item.id, "failed", { stage: null, message: this.#failureMessage(err) });
    }
  }

  /** Resolves once no lesson is being prepared for the goal outside the queue, or the item was stopped. */
  async #preparedElsewhere(goalId: string, signal: AbortSignal): Promise<void> {
    const stopped = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    while (this.#preparer.isPreparing(goalId) && !signal.aborted) {
      await Promise.race([this.#preparer.settled(goalId), stopped]);
    }
  }

  async #build(item: QueueRow, abort: AbortController): Promise<void> {
    if (item.kind === "practice") return this.#buildPractice(item, abort);
    if (item.kind === "rewrite") return this.#buildRewrite(item, abort);
    if (item.kind === "plan") return this.#buildRoadmap(item, abort);
    if (item.kind === "checkpoint") return this.#buildCheckpoint(item, abort);
    if (item.kind === "worksheet") return this.#buildWorksheet(item, abort);
    // (A lesson is about a concept: only a roadmap has none.)
    const conceptId = item.conceptId!;
    const store = this.#store;
    const gone = () => this.#gone(item.id);
    // The planner's lesson starts only while building ahead is allowed (BA1: monthly budget not reached); one the
    // learner explicitly asked for with Prepare my week (BA2) builds whatever the window and budget.
    if (item.auto && !item.explicit) {
      let allowed = false;
      try {
        allowed = await this.#allowedAhead();
      } catch {
        allowed = false;
      }
      if (!allowed) {
        this.#aheadPausedUntil = this.#now() + 60_000;
        return void this.#setState(item.id, "waiting", { stage: null });
      }
    }
    // Count the attempt before any refusal, so a planner lesson that can't be made stops after three tries too.
    if (item.auto) store.bumpQueueAttempts(item.id);
    // A lesson is being prepared for the goal outside the queue (the one made ahead of a study time, or after a lesson):
    // it finishes first, so two aren't written at once, and one on this very concept is found below, not written again.
    await this.#preparedElsewhere(item.goalId, abort.signal);
    if (gone()) return;
    // Stopped while it waited because the models changed: it still waits, and is built with the new ones.
    if (abort.signal.aborted) return;
    // Still something a lesson can be made about: it may have become a big topic, been broken down or linked since.
    // (Or studied another way since it was queued: then there is nothing to build.)
    // (One built again, QL1, is built though a lesson on its concept is there: read now, it may have been marked since.)
    // (So is its focus, QF1: asked to be built again with another one while it waited, it is built with that one.)
    const { rebuild, context } = store.queueItem(item.id);
    const already = rebuild ? null : this.#alreadyThere(item.goalId, conceptId, context);
    const why = this.#studyable(item.goalId, conceptId) ?? already;
    if (why) return void this.#setState(item.id, "failed", { stage: null, message: why });
    this.#setState(item.id, "building", { stage: "planning", message: null });
    const prompt = store.queueItemPrompt(item.id);
    const ahead = item.auto ? { rebuilt: store.queueItem(item.id).aheadRebuilt } : null;
    try {
      const session = await this.#preparer.build(item.goalId, conceptId, context, (p: PrepareProgress) => !gone() && store.updateQueueItem(item.id, { stage: p.stage }), abort.signal, prompt, ahead);
      if (gone()) {
        // Taken out of the queue just as it was finished: the lesson goes with it.
        store.updateSession(session.id, { status: "discarded" });
        return;
      }
      if ((session.blueprint as Blueprint).focus?.conceptId !== conceptId) {
        store.updateSession(session.id, { status: "discarded" });
        return void this.#setState(item.id, "failed", { stage: null, message: "A lesson can't be made about this concept now." });
      }
      this.#setState(item.id, "ready", { stage: null, sessionId: session.id });
    } catch (err) {
      if (gone()) return;
      if (err instanceof CancelledError || abort.signal.aborted) {
        // Stopped because the models changed: built again, from the start, with the new ones.
        this.#setState(item.id, "waiting", { stage: null });
        return;
      }
      this.#setState(item.id, "failed", { stage: null, message: this.#lessonFailure(err, prompt) });
    }
  }

  /** An item being built keeps its prompt (PX3): another asked for now is refused, not dropped without a word. */
  #refuseOtherPrompt(id: string, prompt: ChosenPrompt | null): void {
    const building = this.#store.queueItemPrompt(id);
    if (JSON.stringify(building) === JSON.stringify(prompt)) return;
    throw new StateError("conflict", BUILDING_NOW);
  }

  /** Why a lesson couldn't be built: after an edit to its prompt, an answer that couldn't be read says the edit may be why (PX3). */
  #lessonFailure(err: unknown, prompt: ChosenPrompt | null): string {
    if (prompt?.how === "edited" && err instanceof UnreadableReplyError) return UNREADABLE_AFTER_EDIT.lesson;
    return this.#failureMessage(err);
  }
}
