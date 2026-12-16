import { useEffect, useRef, useState, type ReactNode } from "react";
import * as api from "./api.ts";
import { PanelResizer, useLessonPanel } from "./LessonPanel.tsx";
import { GraphDrawer, NotesDrawer } from "./session/drawers.tsx";
import { LessonRail } from "./session/LessonRail.tsx";
import { useGoalNotes } from "./session/useGoalNotes.ts";
import { useSidePanels } from "./session/useSidePanels.ts";
import { TutorDrawer, type TutorSend } from "./TutorDrawer.tsx";

/** The tools beside a page: shown or not, and what it says. */
interface SideTools {
  /** The page and its tools are showing: the page makes room for a panel that is open. */
  open: boolean;
  node: ReactNode;
}

/**
 * The tools beside a check that is open (CT1): the Graph and the goal's Notes, as beside a lesson, and the tutor,
 * which explains ideas and answers none of the check's questions. Where the goal asks the learner to answer on their
 * own (`tutor` false), the check is closed-book: the pledge says "without notes, other people, or other AI tools", so
 * only the Graph is offered.
 */
export function useCheckTools({ slug, assessmentId, tutor, onOpenGoal }: {
  slug: string;
  /** The check, while it is open; null when the tools aren't offered (it isn't open yet, or is finished). */
  assessmentId: string | null;
  tutor: boolean;
  onOpenGoal: (slug: string) => void;
}): SideTools {
  return useSideTools({
    slug,
    shown: assessmentId !== null,
    tutor,
    conceptId: null,
    assessmentId,
    label: "Tools for this check",
    intro: "Ask about the ideas behind this check. The tutor explains, and leaves its questions to you.",
    onOpenGoal,
  });
}

/**
 * The tools beside a finished lesson read again (LS1): the tutor on its concept, the goal's Notes and the Graph, as
 * beside a lesson under way. Reading the lesson is free; a question to the tutor costs what a reply costs.
 */
export function usePastLessonTools({ slug, conceptId, onOpenGoal }: { slug: string; conceptId: string | null; onOpenGoal: (slug: string) => void }): SideTools {
  return useSideTools({
    slug,
    // (Not until the lesson is read: its goal says whose notebook it is.)
    shown: slug !== "",
    tutor: true,
    conceptId,
    assessmentId: null,
    label: "Lesson tools",
    intro: "Ask about this lesson: an idea it explains, a step of an example, or a check question you got wrong.",
    onOpenGoal,
  });
}

/** The strip at the side of a page, and the panels it opens: the tutor, the goal's Notes and the Graph. */
function useSideTools({ slug, shown, tutor, conceptId, assessmentId, label, intro, onOpenGoal }: {
  slug: string;
  shown: boolean;
  tutor: boolean;
  /** The concept the tutor is asked about; null for none in particular. */
  conceptId: string | null;
  /** A check the tutor is beside (it answers none of its questions); null otherwise. */
  assessmentId: string | null;
  label: string;
  intro: string;
  onOpenGoal: (slug: string) => void;
}): SideTools {
  const panels = useSidePanels();
  const { tutorOpen, setTutorOpen, graph, setGraph, notes, setNotes } = panels;
  const { notebookId, setSavedSeq } = useGoalNotes(slug, notes);
  const tutorShown = shown && tutor && tutorOpen;
  // Closed-book: no notes either (the pledge says so).
  const notebook = tutor ? notebookId : null;
  const open = shown && (tutorShown || graph.open || (notes.open && !!notebook));
  const panel = useLessonPanel(open);
  // A reply still being written when the page is left is stopped: it would be paid for and thrown away.
  const leaving = useRef(new AbortController());
  useEffect(() => {
    const ctrl = new AbortController();
    leaving.current = ctrl;
    return () => ctrl.abort();
  }, []);
  const [quote, setQuote] = useState<string | null>(null);

  if (!shown) return { open: false, node: null };
  const send: TutorSend = (question, onDelta, o) =>
    api.askPracticeTutor(
      slug,
      {
        question,
        quote: o.quote,
        problem: false,
        conceptId,
        assessmentId,
        history: o.history.filter((m) => m.text.trim()).slice(-10).map((m) => ({ role: m.role, text: m.text.slice(0, 8000) })),
      },
      onDelta,
      leaving.current.signal,
    );
  const node = (
    <>
      <LessonRail
        tools
        tutor={tutor}
        label={label}
        notebookId={notebook}
        worksheet={false}
        tutorOpen={tutorShown}
        notesOpen={notes.open}
        graphOpen={graph.open}
        onTutor={panels.toggleTutor}
        onNotes={panels.toggleNotes}
        onGraph={panels.toggleGraph}
        onWorksheet={() => {}}
      />
      {open && <PanelResizer {...panel} />}
      {notebook && notes.open && <NotesDrawer notebookId={notebook} notes={notes} notFound={[]} onClose={() => setNotes((n) => ({ ...n, open: false }))} onChanged={() => setSavedSeq((n) => n + 1)} onShow={() => {}} />}
      {graph.open && <GraphDrawer graph={graph} onClose={() => setGraph((g) => ({ ...g, open: false }))} />}
      {tutor && (
        <TutorDrawer
          initial={[]}
          send={send}
          concept={null}
          gradedOption={false}
          formulas
          intro={intro}
          slug={slug}
          onGoalStarted={() => {}}
          onOpenGoal={onOpenGoal}
          open={tutorShown}
          onClose={() => setTutorOpen(false)}
          quote={quote}
          quoteIsProblem={false}
          onClearQuote={() => setQuote(null)}
          onRestoreQuote={setQuote}
        />
      )}
    </>
  );
  return { open, node };
}
