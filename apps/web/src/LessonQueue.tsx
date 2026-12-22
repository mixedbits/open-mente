import { useEffect, useState } from "react";
import { PromptFailureActions } from "./PromptChoice.tsx";
import * as api from "./api.ts";
import type { Estimate, LearnerRef, LessonQueueView, QueueItem } from "./api.ts";
import { ActionCost, useActionEstimates, useGoalEstimate, type ActionEstimates } from "./CostEstimate.tsx";
import { QueueOutput } from "./QueueOutput.tsx";
import { QueueProgress } from "./QueueProgress.tsx";
import { hasOutput } from "./queueOutput.ts";
import { OPEN_LABEL, canMove, forWhom, isCheckpoint, isPlan, isPractice, isRewrite, isStartingPoint, isWorksheet, itemActions, itemProgress, queueTitle, showToOpen, worksheetRequest, worksheetTitle } from "./queueItems.ts";

export { queueTitle } from "./queueItems.ts";

/** What a queue item is about: its concept, or its goal (a roadmap, QP1; the starting-point check, PQ2), or its milestone (a checkpoint, CQ1), or a worksheet's title (WQ1). */
function aboutWhat(item: QueueItem): string {
  if (isStartingPoint(item)) return item.goalStatement;
  if (isWorksheet(item)) return worksheetTitle(item) ?? "A worksheet";
  if (isCheckpoint(item)) return item.milestoneTitle ?? "a checkpoint";
  if (isPlan(item) || item.conceptTitle === null) return item.goalStatement;
  return item.conceptTitle;
}

/** What building a roadmap again costs: its goal's own estimate, since it may send a PDF (D133). */
function PlanCost({ slug }: { slug: string }) {
  return <ActionCost estimate={useGoalEstimate(slug, null)?.plan} />;
}

/** What building the item again costs: practice problems, or a lesson. (A roadmap's: `PlanCost`; a worksheet's: `WorksheetRetryCost`.) */
function retryEstimate(item: QueueItem, costs: ActionEstimates | null) {
  if (isPractice(item)) return costs?.practice;
  // (A check's cost is shown where it is started, on its page.)
  if (isCheckpoint(item)) return undefined;
  // (A lesson written the other way: on its page.)
  if (isRewrite(item)) return undefined;
  return costs?.session;
}

/** What building a lesson or a roadmap fresh costs (PX3). */
function freshCost(item: QueueItem, costs: ActionEstimates | null) {
  if (isPlan(item)) return costs?.plan;
  return retryEstimate(item, costs);
}

/** What making a worksheet again costs (WQ1), from what was asked for: how many concepts, how many problems. */
function WorksheetRetryCost({ item }: { item: QueueItem }) {
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  useEffect(() => {
    const asked = worksheetRequest(item);
    if (!asked) return;
    let live = true;
    api.worksheetEstimate(item.goalSlug, asked.concepts, asked.count).then((e) => live && setEstimate(e)).catch(() => {});
    return () => {
      live = false;
    };
  }, [item]);
  return <ActionCost estimate={estimate} />;
}

/** The cost beside Try again: a worksheet's is worked out from its request, a roadmap's from its goal, the others are known already. */
function RetryCost({ item, costs }: { item: QueueItem; costs: ActionEstimates | null }) {
  if (isWorksheet(item)) return <WorksheetRetryCost item={item} />;
  if (isPlan(item)) return <PlanCost slug={item.goalSlug} />;
  return <ActionCost estimate={retryEstimate(item, costs)} />;
}

/**
 * For a lesson built again that is ready (QL1): what starting it does to the lesson it replaces. Said to the
 * learner it is for (`mine`), who is the one who can start it.
 */
const REBUILT_READY = "Built again: the lesson it replaces is thrown away when you start this one.";
const rebuiltReady = (item: QueueItem, mine: boolean) => !!item.rebuild && item.state === "ready" && mine;

/**
 * The lesson queue (QU1): lessons asked for ahead, built one after another on this computer whatever page is
 * open, and for whichever learner. Each waits here, ready, until it is started. Changing models pauses it;
 * it goes on when that is done.
 */
export function LessonQueue({
  learners,
  outputsOpen,
  onToggleOutput,
  onStart,
  onOpenGoal,
  onChanged,
}: {
  learners: LearnerRef[];
  /** The items whose model output is shown under them (QO1). */
  outputsOpen: ReadonlySet<string>;
  onToggleOutput: (id: string) => void;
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

  return (
    <section className="lesson-queue">
      <h1>Queue</h1>
      <p className="muted">
        Lessons, practice problems and roadmaps being built for you, one after another, while you do anything else. Add a lesson with <strong>Build lesson</strong> beside a concept on a goal&rsquo;s page.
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
          {view.items.map((item) => {
            const mine = item.learnerId === shown;
            const actions = itemActions(item);
            const outputOpen = outputsOpen.has(item.id);
            return (
              <li key={item.id} className={`queue-item ${item.state}${outputOpen ? " with-output" : ""}`} data-state={item.state}>
                <div className="queue-what">
                  <strong>{queueTitle(item)}</strong>
                  <span className="muted">
                    {!isPlan(item) && <span className="queue-about">{aboutWhat(item)}</span>}
                    {!isPlan(item) && " · "}
                    <button type="button" className="link" disabled={!mine} onClick={() => onOpenGoal(item.goalSlug)}>
                      {item.goalStatement}
                    </button>
                    {learners.length > 1 && <> · for {forWhom(item)}</>}
                  </span>
                  {item.context && !isCheckpoint(item) && !isWorksheet(item) && !isRewrite(item) && <span className="hint">{isPlan(item) ? "Changes asked for" : "Focus"}: {item.context}</span>}
                  {rebuiltReady(item, mine) && <span className="hint">{REBUILT_READY}</span>}
                  <QueueProgress {...itemProgress(view, item)} />
                  {(hasOutput(item) || outputOpen) && (
                    <button type="button" className="link queue-output-toggle" aria-expanded={outputOpen} onClick={() => onToggleOutput(item.id)}>
                      {outputOpen ? "Hide model output" : "Model output"}
                    </button>
                  )}
                </div>
                <div className="queue-actions">
                  {actions.open &&
                    (mine ? (
                      <button type="button" className="btn small" onClick={() => onStart(item)}>
                        {OPEN_LABEL}
                      </button>
                    ) : (
                      <span className="hint">{showToOpen(item)}</span>
                    ))}
                  {actions.retry && (
                    <>
                      <button type="button" className="btn secondary small" onClick={() => act(api.retryQueuedLesson(item.id))}>
                        Try again
                      </button>
                      <RetryCost item={item} costs={costs} />
                    </>
                  )}
                  {/* Built with an edited prompt that failed (PX3): edit it again, or build it fresh. */}
                  {mine && <PromptFailureActions item={item} cost={freshCost(item, costs)} act={act} />}
                  {actions.move && (
                    <>
                      <button type="button" className="btn ghost small" aria-label={`Move ${aboutWhat(item)} sooner`} title="Sooner" disabled={!canMove(view, item, -1)} onClick={() => act(api.moveQueuedLesson(item.id, -1))}>
                        ↑
                      </button>
                      <button type="button" className="btn ghost small" aria-label={`Move ${aboutWhat(item)} later`} title="Later" disabled={!canMove(view, item, 1)} onClick={() => act(api.moveQueuedLesson(item.id, 1))}>
                        ↓
                      </button>
                    </>
                  )}
                  <button type="button" className="btn ghost small" onClick={() => act(api.unqueueLesson(item.id))}>
                    {actions.takeOut}
                  </button>
                </div>
                {outputOpen && <QueueOutput item={item} />}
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
  onShowOutput,
  onDismiss,
  onChanged,
}: {
  item: QueueItem;
  view: LessonQueueView;
  learners: LearnerRef[];
  onStart: (item: QueueItem) => void;
  onOpenQueue: () => void;
  /** Show the item's model output, on the Queue page (QO1). */
  onShowOutput: () => void;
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
  const title = queueTitle(item);
  const actions = itemActions(item);
  return (
    <div className={`toast queue-toast${item.state === "failed" ? " failed" : ""}`} role="status">
      <div className="toast-text">
        <strong>{title}</strong>
        <span className="muted toast-what" title={isPlan(item) ? item.goalStatement : `${aboutWhat(item)}: ${item.goalStatement}`}>
          {aboutWhat(item)}
          {learners.length > 1 && ` · for ${forWhom(item)}`}
        </span>
        <QueueProgress {...itemProgress(view, item)} />
        {rebuiltReady(item, mine) && <span className="hint">{REBUILT_READY}</span>}
        {item.state === "ready" && !mine && <span className="hint">{showToOpen(item)}</span>}
        {others > 0 && <span className="hint">{others} more in the queue</span>}
        {hasOutput(item) && (
          <button type="button" className="link queue-output-toggle" onClick={onShowOutput}>
            Model output
          </button>
        )}
        {error && <span className="error-text">{error}</span>}
      </div>
      <div className="toast-actions">
        {actions.open && mine && (
          <button type="button" className="btn small" onClick={() => onStart(item)}>
            {OPEN_LABEL}
          </button>
        )}
        {actions.retry && (
          <>
            <button type="button" className="btn secondary small" onClick={() => act(api.retryQueuedLesson(item.id))}>
              Try again
            </button>
            <RetryCost item={item} costs={costs} />
          </>
        )}
        {actions.takeOut === "Cancel" && (
          <button type="button" className="btn ghost small" onClick={() => act(api.unqueueLesson(item.id))}>
            {actions.takeOut}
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
