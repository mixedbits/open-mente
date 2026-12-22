import type { ReactNode } from "react";
import * as api from "../api.ts";
import { atLeastProficient, type ConceptView } from "../api.ts";
import { CostHint, costText } from "../CostEstimate.tsx";
import { QueueProgress } from "../QueueProgress.tsx";
import { RowMenu } from "../RowMenu.tsx";
import { canRebuild, refresherStatus, rowState, type RowState } from "../conceptRow.ts";
import { itemActions, itemProgress } from "../queueItems.ts";
import type { RowTools } from "./rowTools.ts";

const READ_HINT = "Read the lesson you took, as it was: free, nothing is written again";
/** What starting a lesson built again does to the one it replaces (QL1). */
const REBUILT_START = "Opens the new lesson, built again. The one it replaces is thrown away when you start the new one (what you answered in it stays counted)";

type Item = { label: string; hint?: string; onSelect: () => void };

/** A row's main action and what its menu holds. */
type Action = { main: ReactNode; items: Item[] };

/** What the actions of a concept's row are put together from. */
interface RowParts {
  c: ConceptView;
  rows: RowTools;
  /** What a lesson costs, in brackets, for a hint. */
  cost: string;
  study: () => void;
  practice: Item[];
  readItem: Item[];
  links: Item[];
  removeParked: Item[];
  /** "Build it again", for a concept with a lesson that is built or under way (QL1). */
  rebuild: Item[];
}

/** Giving the concept its own roadmap, or saying it is the same as one in another goal: until it is proficient. */
function linkItems(c: ConceptView, rows: RowTools): Item[] {
  const { setBreaking } = rows.breakDown;
  const { setLinking, openLinking } = rows.sameAs;
  const { setAgain } = rows.buildAgain;
  if (atLeastProficient(c.status)) return [];
  return [
    { label: "Break down", hint: "Too big for a few lessons? Give it its own roadmap", onSelect: () => (setLinking(null), setAgain(null), setBreaking({ id: c.id, context: "", busy: false, error: null })) },
    { label: "Same as a concept in another goal…", hint: "Studying this in another goal too? Study it once: it counts in both", onSelect: () => (setAgain(null), void openLinking(c.id)) },
  ];
}

/** Throwing away a lesson set aside on this concept, when there is one. */
function removeParkedItems(c: ConceptView, rows: RowTools): Item[] {
  const { goal } = rows;
  const { ownLesson, parked, setLookAgain } = rows.lessons;
  const { setRowError } = rows.sameAs;
  // A lesson set aside on this concept (PK1), not the goal's current one: it can be thrown away.
  const parkedHere = ownLesson?.focusId !== c.id ? (parked.find((p) => p.conceptId === c.id && p.status === "active") ?? parked.find((p) => p.conceptId === c.id)) : undefined;
  if (!parkedHere) return [];
  return [
    {
      label: "Remove this lesson",
      hint: parkedHere.status === "active" ? "Thrown away; what you answered stays counted" : "Thrown away; you can build it again later",
      onSelect: () => {
        setRowError(null);
        api
          .removeParkedLesson(goal.slug, c.id)
          .then(() => setLookAgain((n) => n + 1))
          .catch((e: Error) => setRowError({ id: c.id, message: e.message }));
      },
    },
  ];
}

/** What "Build it again" says in the menu: with a lesson under way, that starting the new one throws that one away. */
export function rebuildHint(underWay: boolean): string {
  if (underWay) return "A new lesson in place of the one in progress: once you start the new one, the one in progress is thrown away (what you answered stays counted)";
  return "A new lesson in place of this one, with a focus if you like";
}

/**
 * "Build it again" (QL1): a new lesson on the concept through the queue, built first. It opens the panel under the
 * row (QF1), where the new lesson can be given a focus and is asked for. `queued`: the lesson there is was built by
 * the queue and nobody started it, so it is replaced at once. `underWay`: a lesson on it is in progress.
 */
function rebuildItems(c: ConceptView, rows: RowTools, queued: boolean, underWay: boolean): Item[] {
  const openPanel = () => {
    rows.sameAs.setLinking(null);
    rows.breakDown.setBreaking(null);
    rows.buildAgain.setAgain({ id: c.id, focus: "", replacedAtOnce: queued });
  };
  return [{ label: "Build it again", hint: rebuildHint(underWay), onSelect: openPanel }];
}

function refresherItem({ c, rows, cost }: RowParts): Item {
  const { queue } = rows.lessons;
  return { label: "Build a refresher lesson", hint: `A new lesson on it, built in the background${cost}`, onSelect: () => queue(c) };
}

/** A big topic that hasn't its own roadmap: the lesson taken on it can be read, nothing else. */
function bigTopicActions(c: ConceptView, read: (() => void) | null, readItem: Item[]) {
  return (
    <>
      {atLeastProficient(c.status) && read && (
        <button type="button" className="btn secondary small" title={READ_HINT} onClick={read}>
          Read lesson
        </button>
      )}
      <RowMenu label={`More for ${c.title}`} items={readItem} />
    </>
  );
}

function newLesson({ c, rows, cost, study, practice, readItem, links }: RowParts): Action {
  const { estimate } = rows;
  const { queue } = rows.lessons;
  const main = (
    <span className="row-build">
      <button type="button" className="btn secondary small" title={`Write this lesson in the background, then start it when you like${cost}`} onClick={() => queue(c)}>Build lesson</button>
      {estimate && <CostHint estimate={estimate.session} />}
    </span>
  );
  // Another length than its hours would give (LL1): kept for the concept, then built.
  const sized = (["short", "long"] as const)
    .filter((l) => l !== (c.lessonLength ?? c.autoLength))
    .map((l): Item => ({ label: `Build a ${l} lesson`, hint: l === "short" ? `The core idea, in fewer parts${cost}` : "More steps and examples; it costs more to write", onSelect: () => queue(c, l) }));
  const items: Item[] = [{ label: "Build and start now", hint: `Built first, ahead of the queue: start it when it's ready${cost}`, onSelect: study }, ...sized, ...practice, ...readItem, ...links];
  return { main, items };
}

/** In the queue, waiting or being built: the row says what the toast and the Queue page say about the item. */
function lessonInQueue(state: Extract<RowState, { kind: "queued" | "building" }>, { c, rows, practice, readItem }: RowParts): Action {
  const { queueChange, queueView } = rows.lessons;
  const main = (
    <span className="row-status" role="status">
      {state.kind === "building" && <span className="row-dot" aria-hidden="true" />}
      <QueueProgress {...itemProgress(queueView, state.item)} />
    </span>
  );
  const hint = state.item.rebuild ? "The lesson there is stays as it was" : "Nothing is built; you can build it again later";
  // (Not in the queue yet while its readings are downloaded: nothing to take out.)
  const takeOut: Item[] = state.item.fetching ? [] : [{ label: itemActions(state.item).takeOut, hint, onSelect: () => queueChange(c, api.unqueueLesson(state.item.id)) }];
  const items: Item[] = [...takeOut, ...practice, ...readItem];
  return { main, items };
}

function failedLesson(state: Extract<RowState, { kind: "failed" }>, { c, rows, cost, practice, readItem }: RowParts): Action {
  const { queueChange } = rows.lessons;
  const main = <button type="button" className="btn secondary small" title={`${state.item.message ?? "It couldn't be built"}${cost}`} onClick={() => queueChange(c, api.retryQueuedLesson(state.item.id))}>Try again</button>;
  const items: Item[] = [{ label: itemActions(state.item).takeOut, hint: "Takes the failed lesson out of the queue; the concept stays", onSelect: () => queueChange(c, api.unqueueLesson(state.item.id)) }, ...practice, ...readItem];
  return { main, items };
}

function builtLesson(state: Extract<RowState, { kind: "built" }>, { c, rows, study, practice, readItem, links, removeParked, rebuild }: RowParts): Action {
  const { onStartQueued } = rows;
  const { dueByConcept, queueChange } = rows.lessons;
  const item = state.item;
  let title = "Opens the lesson as it was built: nothing is written again";
  if (item?.rebuild) title = REBUILT_START;
  const main = (
    <button type="button" className="btn small" title={title} onClick={() => (item && onStartQueued ? onStartQueued(item) : study())}>
      Start lesson
    </button>
  );
  const items: Item[] = [
    ...dueItem(c, rows, dueByConcept.get(c.id)?.length ?? 0),
    ...practice,
    ...rebuild,
    // Built again and not wanted after all: out of the queue, and the lesson there was is this row's again.
    ...(item?.rebuild ? [{ label: "Don't use the new lesson", hint: "It is thrown away: the lesson you had on this concept stays as it was", onSelect: () => queueChange(c, api.unqueueLesson(item.id)) }] : []),
    ...(item ? [] : removeParked),
    ...readItem,
    ...links,
  ];
  return { main, items };
}

function openLesson({ study, practice, removeParked, readItem, rebuild }: RowParts): Action {
  const main = <button type="button" className="btn small" onClick={study}>Continue lesson</button>;
  const items: Item[] = [...practice, ...rebuild, ...removeParked, ...readItem];
  return { main, items };
}

/** One main action for where the concept's lesson stands, the rest in the menu (T4). */
function lessonAction(state: RowState, parts: RowParts): Action {
  const { practice, readItem, links } = parts;
  switch (state.kind) {
    case "new":
      return newLesson(parts);
    case "queued":
    case "building":
      return lessonInQueue(state, parts);
    case "failed":
      return failedLesson(state, parts);
    case "built":
      return builtLesson(state, parts);
    case "open":
      return openLesson(parts);
    case "due":
    case "mastered":
      // Its button is set by proficientRow: Read lesson, else Review.
      return { main: null, items: [...readItem, refresherItem(parts), ...practice] };
    case "locked":
      return { main: null, items: [...readItem, ...links] };
  }
}

/** "N cards due". */
function dueText(due: number): string {
  return `${due} card${due === 1 ? "" : "s"} due`;
}

/** Review in a row's menu, for the cards due on the concept; none when none is due. */
function dueItem(c: ConceptView, rows: RowTools, due: number): Item[] {
  return due ? [{ label: "Review", hint: dueText(due), onSelect: () => rows.setReviewing(c.id) }] : [];
}

/**
 * What a proficient or mastered concept's Review button does, and its hint, when it has no lesson to continue, start or
 * read: the cards due, else practice, else a refresher built in the background.
 */
function reviewAction(state: RowState, parts: RowParts, due: number): [(() => void) | null, string] {
  const { c, rows, cost } = parts;
  const { reviewing, setReviewing, onPractice } = rows;
  const { queue } = rows.lessons;
  const busy = state.kind === "queued" || state.kind === "building";
  if (due) return [() => setReviewing(reviewing === c.id ? null : c.id), dueText(due)];
  if (c.practice) return [() => onPractice(c.id), "Problems on this concept, without a lesson"];
  if (busy) return [null, refresherStatus(state, rows.lessons.queueView) ?? ""];
  return [() => queue(c), `Build a refresher lesson in the background${cost}`];
}

/** A proficient or mastered concept's Review button (RV3), for a row with no lesson to continue, start or read. */
function reviewButton(state: RowState, parts: RowParts, due: number) {
  const { c, rows } = parts;
  const { estimate, reviewing } = rows;
  const busy = state.kind === "queued" || state.kind === "building";
  const status = refresherStatus(state, rows.lessons.queueView);
  const [onReview, title] = reviewAction(state, parts, due);
  const willBuild = onReview !== null && !due && !c.practice;
  return (
    <span className={willBuild ? "row-build" : undefined}>
      <button
        type="button"
        className="btn secondary small"
        title={busy && onReview ? `${title} · ${status}` : title}
        disabled={!onReview}
        {...(due ? { "aria-expanded": reviewing === c.id } : {})}
        onClick={() => onReview?.()}
      >
        Review
      </button>
      {willBuild && estimate && <CostHint estimate={estimate.session} />}
    </span>
  );
}

/**
 * A proficient or mastered concept's row (RV4): its lesson comes first, as on any other row: Continue lesson while one
 * is in progress, Start lesson once one is built, else Read lesson for the one taken. Review (the cards due) is then
 * in the menu. With no lesson to read, the button is Review.
 */
function proficientRow(state: RowState, parts: RowParts, lesson: Action, read: (() => void) | null): Action {
  const { c, rows, readItem } = parts;
  const due = rows.lessons.dueByConcept.get(c.id)?.length ?? 0;
  const reviewItem = dueItem(c, rows, due);
  // (A built lesson's menu has Review already, as on any row.)
  if (state.kind === "built") return lesson;
  if (state.kind === "open") return { main: lesson.main, items: [...reviewItem, ...lesson.items] };
  if (read) {
    // A refresher waiting or being built says so beside the read hint.
    const status = refresherStatus(state, rows.lessons.queueView);
    const title = status ? `${READ_HINT} · ${status}` : READ_HINT;
    const main = (
      <button type="button" className="btn secondary small" title={title} onClick={read}>
        Read lesson
      </button>
    );
    return { main, items: [...reviewItem, ...lesson.items.filter((item) => !readItem.includes(item))] };
  }
  return { main: reviewButton(state, parts, due), items: lesson.items };
}

/** The end of a concept's row: its main action, and the menu of the rest. */
export function RowActions({ c, rows }: { c: ConceptView; rows: RowTools }) {
  const { goal, estimate, lastLesson, ownRoadmap, onReadLesson, onStudy, onPractice } = rows;
  const { ownLesson, parked, queuedLessons, dueByConcept, setLookAgain } = rows.lessons;
  const { studyHere } = rows.sameAs;
  const cost = estimate ? ` (${costText(estimate.session, "a lesson")})` : "";
  const read = onReadLesson && lastLesson.has(c.id) ? () => onReadLesson(lastLesson.get(c.id)!) : null;
  if (c.subgoal?.shared) return <RowMenu label={`More for ${c.title}`} items={[{ label: "Stop using that goal for this topic", hint: `It is this roadmap's own again, to plan or study here. "${c.subgoal.statement}" and everything in it stay as they are`, onSelect: () => void ownRoadmap(c.id) }]} />;
  if (c.sameAs) return <RowMenu label={`More for ${c.title}`} items={[{ label: "Study it here instead", hint: "This goal gets its own lessons on it again. What you've done stays with the other goal's concept", onSelect: () => void studyHere(c.id) }]} />;
  // No menu: the same space, so this row's button lines up with the others'.
  if (c.subgoal) return <span className="row-menu-space" aria-hidden="true" />;
  const readItem: Item[] = read ? [{ label: atLeastProficient(c.status) ? "Read lesson" : "Read last lesson", hint: "The lesson you took, as it was: free, nothing is written again", onSelect: read }] : [];
  if (c.big) return bigTopicActions(c, read, readItem);
  const state = rowState(c, { session: ownLesson, parked, queue: queuedLessons, dueCards: dueByConcept.get(c.id)?.length ?? 0, relaxed: goal.mode === "relaxed" });
  const study = () => {
    onStudy({ id: c.id, title: c.title });
    // Its lesson is being written now: look again, so the row follows it.
    setTimeout(() => setLookAgain((n) => n + 1), 1000);
  };
  const practice: Item[] = c.practice && state.kind !== "locked" ? [{ label: "Practice", hint: "Problems on this concept, without a lesson", onSelect: () => onPractice(c.id) }] : [];
  // (A lesson built again that is ready is in the queue too: asked for once more, it is replaced at once as well.)
  const queuedLesson = state.kind === "built" && !!state.item;
  const rebuild = canRebuild(state) ? rebuildItems(c, rows, queuedLesson, state.kind === "open") : [];
  const parts: RowParts = { c, rows, cost, study, practice, readItem, links: linkItems(c, rows), removeParked: removeParkedItems(c, rows), rebuild };
  let action = lessonAction(state, parts);
  if (atLeastProficient(c.status)) action = proficientRow(state, parts, action, read);
  return (
    <>
      {action.main}
      <RowMenu label={`More for ${c.title}`} items={action.items} />
    </>
  );
}
