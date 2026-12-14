import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { LearnerRef, LessonQueueView, QueueItem } from "./api.ts";
import { ActionCost, useActionEstimates, type ActionEstimates } from "./CostEstimate.tsx";
import { planStageText } from "./PlanBuilder.tsx";
import { buildTimeText, isLesson, isPlan, isPractice } from "./queueItems.ts";
import { prepText } from "./Session.tsx";

/** What a queue item is about: its concept, or, for a roadmap (QP1), its goal. */
function aboutWhat(item: QueueItem): string {
  if (isPlan(item) || item.conceptTitle === null) return item.goalStatement;
  return item.conceptTitle;
}

/** What the Queue page calls an item. */
function rowTitle(item: QueueItem): string {
  if (isPlan(item)) return "Roadmap";
  if (isPractice(item)) return `Practice problems: ${aboutWhat(item)}`;
  return aboutWhat(item);
}

/** What building the item again costs: a roadmap, practice problems, or a lesson. */
function retryEstimate(item: QueueItem, costs: ActionEstimates | null) {
  if (isPlan(item)) return costs?.plan;
  if (isPractice(item)) return costs?.practice;
  return costs?.session;
}

/** What the button that opens a ready item says: a lesson is started, anything else is opened. */
function openLabel(item: QueueItem): string {
  if (isLesson(item)) return "Start";
  return "Open";
}

/** For a lesson built again that is ready (QL1): what starting it does to the lesson it replaces. */
const REBUILT_READY = "Built again: the lesson it replaces is thrown away when you start this one.";
const rebuiltReady = (item: QueueItem) => !!item.rebuild && item.state === "ready";

/** What the toast calls a queue item, by what it is and where it stands. */
export function toastTitle(item: QueueItem): string {
  if (isPlan(item)) {
    if (item.state === "building") return "Building your roadmap";
    if (item.state === "ready") return "Your roadmap is ready";
    if (item.state === "failed") return "Your roadmap couldn't be built";
    return "Roadmap queued";
  }
  if (isPractice(item)) {
    if (item.state === "building") return "Making your practice problems";
    if (item.state === "ready") return "Your practice problems are ready";
    if (item.state === "failed") return "Couldn't make your practice problems";
    return "Practice problems queued";
  }
  if (item.state === "building") return "Building a queued lesson";
  if (item.state === "ready") return "Your queued lesson is ready";
  if (item.state === "failed") return "Couldn't build a queued lesson";
  return "Lesson queued";
}

/** What a queued lesson is doing, in words. `ahead`: how many lessons are built before it. */
function stateText(item: QueueItem, ahead: number): string {
  if (item.state === "building" && isPlan(item)) return planStageText(item.stage);
  if (item.state === "building") return prepText(item.stage ? ({ stage: item.stage } as never) : null);
  if (item.state === "ready") return "Ready";
  if (item.state === "failed") return item.message ?? "Couldn't be built.";
  return ahead === 0 ? "Next" : `Waiting: ${ahead} before it`;
}

/** The time now, read again every second while `ticking`. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

/**
 * How long an item's build has run, counting up every second, or how long it took (QD1). Nothing while it waits.
 * (The gateway and the page are on one computer, so their clocks agree.)
 */
function BuildTime({ item }: { item: QueueItem }) {
  const building = item.state === "building";
  const now = useNow(building);
  const text = buildTimeText(item, now);
  if (text === null) return null;
  return (
    <span className="queue-time" {...(building ? { title: "How long it has been building" } : {})}>
      {text}
    </span>
  );
}

/**
 * The lesson queue (QU1): lessons asked for ahead, built one after another on this computer whatever page is
 * open, and for whichever learner. Each waits here, ready, until it is started. Changing models pauses it;
 * it goes on when that is done.
 */
export function LessonQueue({
  learners,
  onStart,
  onOpenGoal,
  onChanged,
}: {
  learners: LearnerRef[];
  /** Open a ready lesson (it belongs to the learner shown). */
  onStart: (item: QueueItem) => void;
  onOpenGoal: (slug: string) => void;
  /** The queue changed here (for the count beside its link). */
  onChanged?: () => void;
}) {
  const [view, setView] = useState<LessonQueueView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const costs = useActionEstimates();
  const shown = learners.find((l) => l.current)?.id ?? null;
  const nameOf = (item: QueueItem) => item.learnerName ?? "You";

  // Read again every few seconds while lessons are being built, less often when nothing is.
  const busy = !!view?.items.some((i) => i.state === "waiting" || i.state === "building");
  useEffect(() => {
    let live = true;
    const read = () =>
      api
        .getLessonQueue()
        .then((v) => live && (setView(v), setError(null)))
        .catch((e: Error) => live && setError(e.message));
    void read();
    const timer = setInterval(read, busy ? 2000 : 8000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [busy]);

  const act = (p: Promise<LessonQueueView>) =>
    void p.then(
      (v) => {
        setView(v);
        onChanged?.();
      },
      (e: Error) => setError(e.message),
    );

  // Lessons built before each waiting one: the one being built, and those waiting ahead of it.
  let ahead = view?.items.some((i) => i.state === "building") ? 1 : 0;
  return (
    <section className="lesson-queue">
      <h1>Queue</h1>
      <p className="muted">
        Lessons built ahead, one after another, while you do anything else. Add one with <strong>Queue</strong> beside a concept on a goal&rsquo;s page.
      </p>
      {view?.held && (
        <p className="queue-held" role="status">
          Paused while you change models: nothing new starts until you&rsquo;re done. A lesson being built goes on, and is built again with the new model if you change it before it&rsquo;s done.
        </p>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      {view && view.items.length === 0 && <p className="hint">Nothing in the queue.</p>}
      {view && view.items.length > 0 && (
        <ol className="queue-list" role="list">
          {view.items.map((item, k) => {
            const before = ahead;
            if (item.state === "waiting") ahead++;
            const mine = item.learnerId === shown;
            return (
              <li key={item.id} className={`queue-item ${item.state}`} data-state={item.state}>
                <div className="queue-what">
                  <strong>{rowTitle(item)}</strong>
                  <span className="muted">
                    <button type="button" className="link" disabled={!mine} onClick={() => onOpenGoal(item.goalSlug)}>
                      {item.goalStatement}
                    </button>
                    {learners.length > 1 && <> · for {nameOf(item)}</>}
                  </span>
                  {item.context && <span className="hint">{isPlan(item) ? "Changes asked for" : "Focus"}: {item.context}</span>}
                  {rebuiltReady(item) && <span className="hint">{REBUILT_READY}</span>}
                  <span className="queue-status">
                    <span className={item.state === "failed" ? "error-text" : item.state === "building" ? "muted thinking" : "muted"}>{stateText(item, before)}</span>
                    <BuildTime item={item} />
                  </span>
                </div>
                <div className="queue-actions">
                  {item.state === "ready" &&
                    (mine ? (
                      <button type="button" className="btn small" onClick={() => onStart(item)}>
                        {openLabel(item)}
                      </button>
                    ) : (
                      <span className="hint">Show {nameOf(item)} to {openLabel(item).toLowerCase()} it</span>
                    ))}
                  {item.state === "failed" && (
                    <>
                      <button type="button" className="btn secondary small" onClick={() => act(api.retryQueuedLesson(item.id))}>
                        Try again
                      </button>
                      <ActionCost estimate={retryEstimate(item, costs)} />
                    </>
                  )}
                  {item.state === "waiting" && isLesson(item) && (
                    <>
                      <button type="button" className="btn ghost small" aria-label={`Build ${aboutWhat(item)} sooner`} title="Sooner" disabled={k === 0} onClick={() => act(api.moveQueuedLesson(item.id, -1))}>
                        ↑
                      </button>
                      <button type="button" className="btn ghost small" aria-label={`Build ${aboutWhat(item)} later`} title="Later" disabled={k === view.items.length - 1} onClick={() => act(api.moveQueuedLesson(item.id, 1))}>
                        ↓
                      </button>
                    </>
                  )}
                  <button type="button" className="btn ghost small" onClick={() => act(api.unqueueLesson(item.id))}>
                    {item.state === "building" ? "Cancel" : "Remove"}
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** The item put in the queue last. */
function lastQueued(items: QueueItem[]): QueueItem | null {
  let last: QueueItem | null = null;
  for (const item of items) {
    if (!last || (item.createdAt ?? "") >= (last.createdAt ?? "")) last = item;
  }
  return last;
}

/** Is the item still under way: waiting its turn, or being built? */
const underWay = (state: QueueItem["state"]) => state === "waiting" || state === "building";

/** Was the item dismissed as it is now? One dismissed while under way stays so until it is ready or has failed. */
function isDismissed(item: QueueItem, dismissedIn: QueueItem["state"] | undefined): boolean {
  if (dismissedIn === undefined) return false;
  if (underWay(dismissedIn) && underWay(item.state)) return true;
  return dismissedIn === item.state;
}

/**
 * The dismissals that still hold for the queue as it is now. One is forgotten once its item is seen in a state it
 * doesn't cover (dismissed as failed, then tried again: if it fails again, the toast says so) or is gone.
 */
export function dismissalsKept(dismissed: ReadonlyMap<string, QueueItem["state"]>, view: LessonQueueView): ReadonlyMap<string, QueueItem["state"]> {
  const kept = new Map<string, QueueItem["state"]>();
  for (const item of view.items) {
    const dismissedIn = dismissed.get(item.id);
    if (dismissedIn !== undefined && isDismissed(item, dismissedIn)) kept.set(item.id, dismissedIn);
  }
  if (kept.size === dismissed.size) return dismissed;
  return kept;
}

/** The dismissals without this item's: it was asked for again, so its toast is shown again. */
export function dismissalsWithout(dismissed: ReadonlyMap<string, QueueItem["state"]>, id: string): ReadonlyMap<string, QueueItem["state"]> {
  if (!dismissed.has(id)) return dismissed;
  const rest = new Map(dismissed);
  rest.delete(id);
  return rest;
}

/**
 * Which queued item the toast is about (QU2): one that failed or is ready, until dismissed (it needs the
 * learner); else, of those waiting or being built, the one the learner queued last. Null when there's nothing to say.
 * `dismissed`: each dismissed item's state when it was dismissed (one dismissed while under way is shown again when
 * it is ready or has failed; one that failed is shown again when it fails again).
 */
export function toastItem(view: LessonQueueView | null, dismissed: ReadonlyMap<string, QueueItem["state"]>): QueueItem | null {
  const shown = (view?.items ?? []).filter((i) => !isDismissed(i, dismissed.get(i.id)));
  const needsLearner = shown.find((i) => i.state === "failed") ?? shown.find((i) => i.state === "ready");
  if (needsLearner) return needsLearner;
  return lastQueued(shown.filter((i) => underWay(i.state)));
}

/**
 * The lesson queue's toast (QU2): what is queued and how far along it is, wherever the learner is, with Cancel;
 * then Start when it's ready, or the reason and a retry when it failed.
 */
export function QueueToast({
  item,
  view,
  learners,
  onStart,
  onOpenQueue,
  onDismiss,
  onChanged,
}: {
  item: QueueItem;
  view: LessonQueueView;
  learners: LearnerRef[];
  onStart: (item: QueueItem) => void;
  onOpenQueue: () => void;
  onDismiss: (item: QueueItem) => void;
  /** The queue changed from here. */
  onChanged: (view: LessonQueueView) => void;
}) {
  const costs = useActionEstimates();
  const [error, setError] = useState<string | null>(null);
  const act = (p: Promise<LessonQueueView>) =>
    void p.then(
      (v) => {
        setError(null);
        onChanged(v);
      },
      (e: Error) => setError(e.message),
    );
  const mine = item.learnerId === (learners.find((l) => l.current)?.id ?? null);
  const others = view.items.filter((i) => i.id !== item.id && i.state !== "failed").length;
  const ahead = item.state === "waiting" ? view.items.filter((i) => i.state === "building").length + view.items.slice(0, view.items.indexOf(item)).filter((i) => i.state === "waiting").length : 0;
  const title = toastTitle(item);
  return (
    <div className={`toast queue-toast${item.state === "failed" ? " failed" : ""}`} role="status">
      <div className="toast-text">
        <strong>{title}</strong>
        <span className="muted toast-what" title={isPlan(item) ? item.goalStatement : `${aboutWhat(item)}: ${item.goalStatement}`}>
          {aboutWhat(item)}
          {learners.length > 1 && ` · for ${item.learnerName ?? "you"}`}
        </span>
        <span className="queue-status">
          {item.state !== "ready" && <span className={item.state === "failed" ? "error-text toast-error" : item.state === "building" ? "muted thinking" : "muted"} {...(item.state === "failed" ? { title: stateText(item, ahead) } : {})}>{view.held && item.state !== "failed" ? "Paused while you change models" : stateText(item, ahead)}</span>}
          <BuildTime item={item} />
        </span>
        {rebuiltReady(item) && mine && <span className="hint">{REBUILT_READY}</span>}
        {item.state === "ready" && !mine && <span className="hint">Show {item.learnerName ?? "that learner"} to {openLabel(item).toLowerCase()} it.</span>}
        {others > 0 && <span className="hint">{others} more in the queue</span>}
        {error && <span className="error-text">{error}</span>}
      </div>
      <div className="toast-actions">
        {item.state === "ready" && mine && (
          <button type="button" className="btn small" onClick={() => onStart(item)}>
            {openLabel(item)}
          </button>
        )}
        {item.state === "failed" && (
          <>
            <button type="button" className="btn secondary small" onClick={() => act(api.retryQueuedLesson(item.id))}>
              Try again
            </button>
            <ActionCost estimate={retryEstimate(item, costs)} />
          </>
        )}
        {(item.state === "building" || item.state === "waiting") && (
          <button type="button" className="btn ghost small" onClick={() => act(api.unqueueLesson(item.id))}>
            Cancel
          </button>
        )}
        <button type="button" className="btn ghost small" onClick={onOpenQueue}>
          Queue
        </button>
        <button type="button" className="btn ghost small" onClick={() => onDismiss(item)}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
