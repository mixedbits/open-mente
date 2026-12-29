import * as api from "../api.ts";
import { Assessment } from "../Assessment.tsx";
import { Notebooks } from "../Notebooks.tsx";
import { PastLesson } from "../PastLesson.tsx";
import { Practice } from "../Practice.tsx";
import { Reader } from "../Reader.tsx";
import { Session } from "../Session.tsx";
import { WorksheetPage } from "../Worksheets.tsx";
import type { AppActions } from "./actions.ts";
import type { AppState } from "./state.ts";

export function sessionScreen(app: AppState, actions: AppActions) {
  const { goal, studyConcept, sessionContext, reopened, showNote, setGoals, readQueue, setWorksheetId, setView } = app;
  return goal ? (
    <Session
      key={`${goal.goal.id}-${studyConcept?.id ?? "next"}-${sessionContext ?? ""}-${reopened}`}
      slug={goal.goal.slug}
      goalStatement={goal.goal.statement}
      conceptId={studyConcept?.id ?? null}
      conceptTitle={studyConcept?.title ?? null}
      context={sessionContext}
      showNote={showNote}
      onExit={() => void actions.load(goal.goal.slug)}
      onGoalStarted={() => void api.listGoals().then(setGoals).catch(() => {})}
      onOpenGoal={(slug) => void actions.load(slug)}
      onQueueChanged={() => void readQueue()}
      onStartQueued={actions.startQueued}
      onWorksheet={(id) => {
        setWorksheetId(id);
        setView("worksheet");
      }}
    />
  ) : null;
}

export function pastLessonScreen(app: AppState, actions: AppActions) {
  const { pastLesson, setPastLesson, goal, setView } = app;
  return pastLesson ? (
    <PastLesson
      key={pastLesson.id}
      sessionId={pastLesson.id}
      backTo={pastLesson.back === "notebooks" ? "Notebooks" : null}
      onBack={() => (pastLesson.back === "notebooks" ? setView("notebooks") : void actions.load(goal?.goal.slug))}
      onOpen={(id) => setPastLesson({ ...pastLesson, id })}
      onOpenGoal={(slug) => void actions.load(slug)}
    />
  ) : null;
}

export function worksheetScreen(app: AppState, actions: AppActions) {
  const { worksheetId, goal } = app;
  return worksheetId ? <WorksheetPage key={worksheetId} id={worksheetId} onBack={() => void actions.load(goal?.goal.slug)} onOpenGoal={(slug) => void actions.load(slug)} /> : null;
}

export function practiceScreen(app: AppState, actions: AppActions) {
  const { practiceConcept, goal } = app;
  return practiceConcept ? <Practice key={practiceConcept} conceptId={practiceConcept} onBack={() => void actions.load(goal?.goal.slug)} onOpenGoal={(slug) => void actions.load(slug)} /> : null;
}

export function assessmentScreen(app: AppState, actions: AppActions) {
  const { goal, assessment } = app;
  return goal && assessment ? (
    <Assessment key={JSON.stringify(assessment)} slug={goal.goal.slug} goalStatement={goal.goal.statement} start={assessment} onExit={() => void actions.load(goal.goal.slug)} onQueueChanged={() => void app.readQueue()} onOpenGoal={(other) => void actions.load(other)} onReadLesson={(id) => actions.readLesson(id, "goal")} />
  ) : null;
}

export function readerScreen(app: AppState) {
  const { reading, readingAt, setView } = app;
  return reading ? (
    <Reader
      key={`${reading}:${readingAt.passage ?? ""}`}
      sourceId={reading}
      find={readingAt.passage}
      onBack={() => setView(readingAt.from)}
      onNotebooks={() => setView("notebooks")}
    />
  ) : null;
}

/** Show where a note came from: its document in the reader, or its lesson. Says why when it can't. */
async function showNoteSource(app: AppState, actions: AppActions, note: api.NoteSummary, goalSlug: string | null) {
  const { setReading, setReadingAt, setView, setShowNote } = app;
  const o = note.origin;
  if (o?.kind === "resource" && o.resourceId !== undefined) {
    setReading(o.resourceId);
    setReadingAt({ passage: note.quote, from: "notebooks" });
    setView("reader");
    return;
  }
  // A note made in a lesson: that lesson is opened at the passage, if it is the one under way; a finished
  // one is opened to read again, as it was taken (LS1). Opening it never prepares a lesson (that would
  // spend model calls for a look at a note).
  if (!goalSlug || !o?.sessionId) return "This note's lesson can't be opened from here.";
  const now = await api.getSession(goalSlug).catch(() => null);
  if (now?.session?.id !== o.sessionId || now.session.status !== "active") {
    // The gateway says why it can't be read (not finished, or gone); the passage is kept in the note.
    const why = await api.getPastLesson(o.sessionId).then(
      () => null,
      (e: Error) => e.message,
    );
    if (why) return why;
    return void actions.readLesson(o.sessionId, "notebooks");
  }
  setShowNote({ noteId: note.id, sessionId: o.sessionId, seq: Date.now() });
  await actions.openSession(goalSlug, null, null);
}

export function notebooksScreen(app: AppState, actions: AppActions) {
  const { goal } = app;
  return <Notebooks startSlug={goal?.goal.slug ?? null} onShow={(note, goalSlug) => showNoteSource(app, actions, note, goalSlug)} />;
}
