import type { ReactNode, RefObject } from "react";
import { useLessonVersions } from "./LessonVersions.tsx";
import * as api from "../api.ts";
import type { PastLessonView, SessionView } from "../api.ts";
import { useActionEstimates } from "../CostEstimate.tsx";
import { HighlightNote } from "../HighlightNote.tsx";
import { PanelResizer, useLessonPanel } from "../LessonPanel.tsx";
import { anchorOf, fingerprint, useNoteMarks } from "../marks.ts";
import { NoteChoices } from "../NoteChoices.tsx";
import { ReportProblem } from "../ReportProblem.tsx";
import { TutorDrawer } from "../TutorDrawer.tsx";
import { GraphDrawer, NotesDrawer, SketchbookDrawer } from "./drawers.tsx";
import { LessonRail } from "./LessonRail.tsx";
import { NoteAddedToast } from "./NoteAddedToast.tsx";
import { SelectionButtons } from "./SelectionButtons.tsx";
import { useGoalNotes } from "./useGoalNotes.ts";
import { useHighlight, type Picked } from "./useHighlight.ts";
import { useSidePanels } from "./useSidePanels.ts";
import { lessonRejoin } from "./lessonRejoin.ts";

/** The tools of a finished lesson read again, and where its text is (for its marks). */
interface PastLessonTools {
  /** A panel is open: the page makes room for it. */
  open: boolean;
  /** The lesson's explanation: what is highlighted in it is marked there. */
  lessonText: RefObject<HTMLDivElement | null>;
  node: ReactNode;
  /** The lesson's Versions control (LC1), beside "How this was made"; null while it has none. */
  versionsControl: ReactNode;
}

/**
 * A finished lesson read again is open-book (LS3): as while it was taken, a passage selected in it can be put to the
 * lesson's own tutor (the same conversation, which knows the lesson), noted in the goal's notebook, graphed, or
 * reported as a problem (and the explanation corrected), and the passages noted from it are marked in its text. The strip at the side holds the tutor, the Notes, the Graph and the lesson's Sketchbook (SK13).
 * Its tutor changes it when asked, as during the lesson (LC1), and its versions can be read and brought back.
 * Reading it is free; a question to the tutor, or a report, costs what its call costs. Its check isn't taken again.
 */
export function usePastLessonTools(view: PastLessonView | null, onOpenGoal: (slug: string) => void, onLessonChanged: (session: SessionView) => void): PastLessonTools {
  const session = view?.session ?? null;
  const slug = view?.goal.slug ?? "";
  const focus = session?.blueprint.focus ?? null;
  const panels = useSidePanels();
  const { tutorOpen, setTutorOpen, graph, setGraph, notes, setNotes } = panels;
  const { notebookId, saved, lessonText, setSavedSeq, added, setAdded } = useGoalNotes(slug, notes);
  const { quote, setQuoteText, setQuote, pick, setPick, noting, setNoting, reporting, setReporting } = useHighlight();
  const costs = useActionEstimates();
  const versions = useLessonVersions(session, onLessonChanged);
  // Passages noted from this lesson's text (or an earlier lesson on the same concept) are marked in it.
  const here = saved.filter((n) => n.quote && n.origin?.kind === "session" && (n.origin.sessionId === session?.id || (!!focus && n.origin.conceptId === focus.conceptId)));
  const marks = useNoteMarks(
    lessonText,
    here.map((n) => ({ id: n.id, quote: n.quote, text: n.origin?.by === "tutor" ? "" : n.text, anchor: n.origin?.anchor ?? null, expected: !!n.origin?.anchor && n.origin.sessionId === session?.id })),
    // Placed again when a report corrects the lesson's text.
    { onOpen: panels.openNote, version: `${session?.id}:${fingerprint(JSON.stringify(session?.lesson ?? null))}` },
  );
  const open = !!session && (tutorOpen || graph.open || panels.sketchbookOpen || (notes.open && !!notebookId));
  const panel = useLessonPanel(open);
  if (!session || !view) return { open: false, lessonText, node: null, versionsControl: null };

  const origin = { kind: "session" as const, label: focus?.title ?? view.goal.statement, sessionId: session.id, ...(focus ? { conceptId: focus.conceptId } : {}) };

  /** Ask the tutor about the selection. */
  function askPicked(picked: Picked) {
    setQuote(picked.text);
    setPick(null);
    panels.showTutor();
    window.getSelection()?.removeAllRanges();
  }
  /** Note the selection, with where in the explanation it is (worked out now, while it is still selected). */
  function notePicked(picked: Picked) {
    const sel = window.getSelection();
    const root = lessonText.current;
    const inText = !!root && !!sel && sel.rangeCount > 0 && root.contains(sel.anchorNode) && root.contains(sel.focusNode);
    setNoting({ text: picked.text, x: picked.mid, top: picked.top, bottom: picked.bottom, anchor: inText ? anchorOf(root, sel.getRangeAt(0)) : null });
    setPick(null);
  }
  /** Report the selection as wrong. */
  function reportPicked(picked: Picked) {
    setReporting({ text: picked.text, x: picked.mid, top: picked.top, bottom: picked.bottom });
    setPick(null);
  }
  /** Graph the selection, a formula. */
  function graphPicked(picked: Picked) {
    setGraph((g) => ({ open: true, start: picked.text, seq: g.seq + 1, view: undefined }));
    panels.setSketchbookOpen(false);
    setPick(null);
    setTutorOpen(false);
    setNotes((n) => ({ ...n, open: false }));
    window.getSelection()?.removeAllRanges();
  }
  /** A note on a passage was saved: the notes beside the lesson show it, and its passage is marked. */
  function noted(note: { id: number; notebookId: number }) {
    setNoting(null);
    setAdded({ noteId: note.id, here: note.notebookId === notebookId });
    setNotes((n) => ({ ...n, refresh: n.refresh + 1 }));
  }
  /** Keep a tutor reply as a note, titled with the question it answered. */
  async function keepReply(question: string, reply: string, about: string | null) {
    if (!notebookId) return;
    await api.addNote(notebookId, {
      title: (question || "From your tutor").replace(/\s+/g, " ").slice(0, 200),
      doc: await api.noteDoc(reply),
      ...(about ? { quote: about.slice(0, 4000) } : {}),
      origin: { ...origin, by: "tutor" },
    });
    setNotes((n) => (n.open ? { ...n, refresh: n.refresh + 1 } : n));
  }
  /** Show a note's passage, from the notes beside the lesson: here when it is marked in this lesson's text. */
  function showPassage(note: api.NoteSummary): string | void {
    if (marks.reveal(note.id)) return;
    if (note.origin?.kind === "session" && note.origin.sessionId === session?.id) return "This was highlighted outside the explanation: in a question of this lesson, or in your conversation with the tutor.";
    return "That passage isn't in this lesson. It is kept in the note.";
  }

  const node = (
    <>
      <LessonRail
        tools
        label="Lesson tools"
        notebookId={notebookId}
        worksheet={false}
        tutorOpen={tutorOpen}
        notesOpen={notes.open}
        graphOpen={graph.open}
        sketchbookOpen={panels.sketchbookOpen}
        onTutor={panels.toggleTutor}
        onNotes={panels.toggleNotes}
        onGraph={panels.toggleGraph}
        onSketchbook={panels.toggleSketchbook}
        onWorksheet={() => {}}
      />
      {pick && <SelectionButtons pick={pick} notebookId={notebookId} noting={!!noting} canReport={pick.lesson && !reporting} onAsk={askPicked} onNote={notePicked} onReport={reportPicked} onGraph={graphPicked} />}
      {reporting && (
        <ReportProblem key={reporting.text} sessionId={session.id} quote={reporting.text} at={reporting} estimate={costs?.report} onDone={onLessonChanged} onClose={() => setReporting(null)} />
      )}
      {versions.dialog}
      <NoteChoices at={marks.choices} onOpen={panels.openNote} onClose={marks.closeChoices} />
      {marks.tip && <div className="note-mark-tip" role="tooltip" style={{ left: Math.max(8, Math.min(marks.tip.x + 12, window.innerWidth - 300)), top: Math.min(marks.tip.y + 18, window.innerHeight - 110) }}>{marks.tip.text}</div>}
      {noting && notebookId && (
        <HighlightNote key={noting.text} quote={noting.text} at={noting} notebookId={notebookId} origin={{ ...origin, ...(noting.anchor ? { anchor: noting.anchor } : {}) }} onSaved={noted} onCancel={() => setNoting(null)} />
      )}
      {added && (
        <NoteAddedToast
          added={added}
          onOpen={(noteId) => {
            panels.openAddedNote(noteId);
            setAdded(null);
          }}
        />
      )}
      {open && <PanelResizer {...panel} />}
      {notebookId && notes.open && <NotesDrawer notebookId={notebookId} notes={notes} notFound={marks.missing} onClose={() => setNotes((n) => ({ ...n, open: false }))} onChanged={() => setSavedSeq((n) => n + 1)} onShow={showPassage} />}
      {graph.open && <GraphDrawer graph={graph} onClose={() => setGraph((g) => ({ ...g, open: false }))} />}
      {panels.sketchbookOpen && <SketchbookDrawer slug={slug} sessionId={session.id} onClose={() => panels.setSketchbookOpen(false)} onGoToReply={panels.showReplyWith} />}
      <TutorDrawer
        showModel
        formulas
        initial={session.messages}
        send={async (q, onDelta, o) => {
          let made: api.LessonChangeMade | undefined;
          await api.askTutor(session.id, q, onDelta, o.signal, false, o.onChecking, o.quote, o.problem, o.graph, (change, next) => {
            made = change;
            onLessonChanged(next);
          }, o.onChanging, o.onQueued);
          return made;
        }}
        rejoin={lessonRejoin(session.id, onLessonChanged, async () => (await api.getPastLesson(session.id)).session)}
        reread={async () => (await api.getPastLesson(session.id)).session.messages}
        reveal={panels.reveal}
        estimate={costs?.lessonTutor}
        most={costs?.lessonTutorMore}
        mostWith="a drawing or a change to the lesson"
        renderChange={versions.changeLine}
        concept={focus?.title ?? null}
        gradedOption={false}
        intro="Ask about this lesson, or ask the tutor to change it: select a passage to ask about it, note it, or graph a formula."
        slug={slug}
        onGoalStarted={() => {}}
        onOpenGoal={onOpenGoal}
        open={tutorOpen}
        onClose={() => setTutorOpen(false)}
        quote={quote}
        quoteIsProblem={false}
        onClearQuote={() => setQuoteText(null)}
        onRestoreQuote={setQuoteText}
        {...(notebookId ? { onKeep: keepReply } : {})}
      />
    </>
  );
  return { open, lessonText, node, versionsControl: versions.control };
}
