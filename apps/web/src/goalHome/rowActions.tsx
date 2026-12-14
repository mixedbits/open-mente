import type { ReactNode } from "react";
import * as api from "../api.ts";
import type { ConceptView } from "../api.ts";
import { CostHint, costText } from "../CostEstimate.tsx";
import { RowMenu } from "../RowMenu.tsx";
import { canRebuild, ordinal, rowState, type RowState } from "../conceptRow.ts";
import type { RowTools } from "./rowTools.ts";

/** What a lesson being built in the queue is doing, on its concept's row. */
const BUILD_STAGE: Record<string, string> = { planning: "choosing what to cover", lesson: "writing the explanation", practice: "making practice" };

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

/** Giving the concept its own roadmap, or saying it is the same as one in another goal: until it is mastered. */
function linkItems(c: ConceptView, rows: RowTools): Item[] {
  const { setBreaking } = rows.breakDown;
  const { setLinking, openLinking } = rows.sameAs;
  if (c.status === "mastered") return [];
  return [
    { label: "Break down", hint: "Too big for a few lessons? Give it its own roadmap", onSelect: () => (setLinking(null), setBreaking({ id: c.id, context: "", busy: false, error: null })) },
    { label: "Same as a concept in another goal…", hint: "Studying this in another goal too? Study it once: it counts in both", onSelect: () => void openLinking(c.id) },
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

/**
 * "Build it again" (QL1): a new lesson on the concept through the queue, built first. The lesson there is (under
 * way, set aside, or prepared ahead) stays until the new one is started; one the queue built and nobody started
 * (`queued`) is replaced at once.
 */
function rebuildItems(c: ConceptView, rows: RowTools, cost: string, queued: boolean): Item[] {
  let hint = `A new lesson in place of this one, built first: this one stays until you start the new one${cost}`;
  if (queued) hint = `A new lesson in place of this one, built first${cost}`;
  return [{ label: "Build it again", hint, onSelect: () => rows.lessons.rebuild(c) }];
}

function refresherItem({ c, rows, cost }: RowParts): Item {
  const { queue } = rows.lessons;
  return { label: "Build a refresher lesson", hint: `A new lesson on it, built in the background${cost}`, onSelect: () => queue(c) };
}

/** A big topic that hasn't its own roadmap: the lesson taken on it can be read, nothing else. */
function bigTopicActions(c: ConceptView, read: (() => void) | null, readItem: Item[]) {
  return (
    <>
      {c.status === "mastered" && read && (
        <button type="button" className="btn secondary small" title="Read the lesson you took, as it was: free, nothing is written again" onClick={read}>
          Review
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
  const items: Item[] = [{ label: "Build and start now", hint: `Built first, ahead of the queue: start it when it's ready${cost}`, onSelect: study }, ...practice, ...readItem, ...links];
  return { main, items };
}

function lessonInQueue(state: Extract<RowState, { kind: "queued" | "building" }>, { c, rows, practice, readItem }: RowParts): Action {
  const { queueChange } = rows.lessons;
  const main = (
    <span className="row-status" role="status">
      {state.kind === "queued" ? `Queued · ${ordinal(state.position)} in line` : <><span className="row-dot" aria-hidden="true" />Building · {BUILD_STAGE[state.item.stage ?? ""] ?? "starting"}…</>}
    </span>
  );
  const items: Item[] = [{ label: state.kind === "queued" ? "Remove from queue" : "Cancel", hint: "Nothing is built; you can build it again later", onSelect: () => queueChange(c, api.unqueueLesson(state.item.id)) }, ...practice, ...readItem];
  return { main, items };
}

function failedLesson(state: Extract<RowState, { kind: "failed" }>, { c, rows, cost, practice, readItem }: RowParts): Action {
  const { queueChange } = rows.lessons;
  const main = <button type="button" className="btn secondary small" title={`${state.item.message ?? "It couldn't be built"}${cost}`} onClick={() => queueChange(c, api.retryQueuedLesson(state.item.id))}>Try again</button>;
  const items: Item[] = [{ label: "Remove from queue", onSelect: () => queueChange(c, api.unqueueLesson(state.item.id)) }, ...practice, ...readItem];
  return { main, items };
}

function builtLesson(state: Extract<RowState, { kind: "built" }>, { c, rows, study, practice, readItem, links, removeParked, rebuild }: RowParts): Action {
  const { onStartQueued, setReviewing } = rows;
  const { dueByConcept, queueChange } = rows.lessons;
  const item = state.item;
  let title = "Opens the lesson as it was built: nothing is written again";
  if (item?.rebuild) title = REBUILT_START;
  const main = (
    <button type="button" className="btn small" title={title} onClick={() => (item && onStartQueued ? onStartQueued(item) : study())}>
      Start lesson
    </button>
  );
  const dueHere = dueByConcept.get(c.id)?.length ?? 0;
  const items: Item[] = [
    // A refresher on a mastered concept: its due cards are reviewed from here.
    ...(dueHere ? [{ label: "Review", hint: `${dueHere} card${dueHere === 1 ? "" : "s"} due`, onSelect: () => setReviewing(c.id) }] : []),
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
      // Its button, Review, is set by reviewButton.
      return { main: null, items: [...readItem, refresherItem(parts), ...practice] };
    case "locked":
      return { main: null, items: [...readItem, ...links] };
  }
}

/** A refresher lesson's place in the queue, for a mastered concept's Review button. */
function refresherStatus(state: RowState): string | null {
  if (state.kind === "queued") return `Refresher queued, ${ordinal(state.position)} in line`;
  if (state.kind === "building") return "Building a refresher lesson";
  return null;
}

/** What a mastered concept's Review does, and its hint: the first of these that applies. */
function reviewAction(state: RowState, parts: RowParts, read: (() => void) | null, due: number): [(() => void) | null, string] {
  const { c, rows, cost, study } = parts;
  const { reviewing, setReviewing, onStartQueued, onPractice } = rows;
  const { queue } = rows.lessons;
  const busy = state.kind === "queued" || state.kind === "building";
  if (due) return [() => setReviewing(reviewing === c.id ? null : c.id), `${due} card${due === 1 ? "" : "s"} due`];
  if (state.kind === "open") return [study, "Continue your refresher lesson"];
  if (state.kind === "built") return [() => (state.item && onStartQueued ? onStartQueued(state.item) : study()), "Start your refresher lesson: it is built, nothing is written again"];
  if (read) return [read, "Read the lesson you took, as it was: free, nothing is written again"];
  if (c.practice) return [() => onPractice(c.id), "Problems on this concept, without a lesson"];
  if (busy) return [null, refresherStatus(state) ?? ""];
  return [() => queue(c), `Build a refresher lesson in the background${cost}`];
}

/**
 * A mastered lesson always says just "Review" (RV3). What it does: the cards due, else the refresher
 * lesson (continued, or started once built), else the lesson taken, else practice, else a refresher
 * built in the background. The rest stays in the menu.
 */
function reviewButton(state: RowState, parts: RowParts, read: (() => void) | null) {
  const { c, rows } = parts;
  const { estimate, reviewing } = rows;
  const { dueByConcept } = rows.lessons;
  const busy = state.kind === "queued" || state.kind === "building";
  const status = refresherStatus(state);
  // Cards due come first, even with a refresher lesson open, queued or built.
  const due = dueByConcept.get(c.id)?.length ?? 0;
  const [onReview, title] = reviewAction(state, parts, read, due);
  const willBuild = onReview !== null && !due && !read && !c.practice && !["open", "built"].includes(state.kind);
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
  const readItem: Item[] = read ? [{ label: c.status === "mastered" ? "Read lesson" : "Read last lesson", hint: "The lesson you took, as it was: free, nothing is written again", onSelect: read }] : [];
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
  const rebuild = canRebuild(state) ? rebuildItems(c, rows, cost, queuedLesson) : [];
  const parts: RowParts = { c, rows, cost, study, practice, readItem, links: linkItems(c, rows), removeParked: removeParkedItems(c, rows), rebuild };
  const lesson = lessonAction(state, parts);
  const main = c.status === "mastered" ? reviewButton(state, parts, read) : lesson.main;
  return (
    <>
      {main}
      <RowMenu label={`More for ${c.title}`} items={lesson.items} />
    </>
  );
}
