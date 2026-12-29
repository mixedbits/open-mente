import { LuBackpack, LuBookImage, LuChartSpline, LuClipboardList, LuFilePlus2, LuMessageCircleQuestion, LuNotebookPen } from "react-icons/lu";

/** The lesson's tools, in a strip down the side: each with its icon and name. */
export function LessonRail({ tools, tutor = true, label = "Lesson tools", notebookId, worksheet, tutorOpen, notesOpen, graphOpen, sketchbookOpen = false, onTutor, onNotes, onGraph, onSketchbook, onWorksheet, onHomework, onNewLesson }: {
  /** The lesson is under way and not finished: every tool is offered, not the notes alone. */
  tools: boolean;
  /** The tutor is offered with the other tools (not beside a closed-book check, CT1). */
  tutor?: boolean;
  /** What the strip is named for a screen reader. */
  label?: string;
  /** The goal's notebook, once it is read. */
  notebookId: number | null;
  /** The lesson has a concept with practice problems: a worksheet can be made on it. */
  worksheet: boolean;
  tutorOpen: boolean;
  notesOpen: boolean;
  graphOpen: boolean;
  /** The lesson's Sketchbook is open (SK13). */
  sketchbookOpen?: boolean;
  onTutor: () => void;
  onNotes: () => void;
  onGraph: () => void;
  /** Open the sketches the tutor drew in this lesson (SK13); absent where there is none to show. */
  onSketchbook?: () => void;
  onWorksheet: () => void;
  /** Open this lesson's homework (HW1a); absent beside a check. */
  onHomework?: (() => void) | undefined;
  /** Have another lesson built in place of this one (RM1); absent where there is none to replace, or one is on its way. */
  onNewLesson?: (() => void) | undefined;
}) {
  return (
    <nav className="lesson-rail" aria-label={label}>
      {tools && tutor && <button
        type="button"
        className={tutorOpen ? "active" : ""}
        aria-pressed={tutorOpen}
        onClick={onTutor}
      >
        <LuMessageCircleQuestion aria-hidden="true" />
        <span>Ask the tutor</span>
      </button>}
      {notebookId && (
        <button
          type="button"
          className={notesOpen ? "active" : ""}
          aria-pressed={notesOpen}
          onClick={onNotes}
        >
          <LuNotebookPen aria-hidden="true" />
          <span>Notes</span>
        </button>
      )}
      {tools && <button
        type="button"
        className={graphOpen ? "active" : ""}
        aria-pressed={graphOpen}
        onClick={onGraph}
      >
        <LuChartSpline aria-hidden="true" />
        <span>Graph</span>
      </button>}
      {/* The sketches the tutor drew in this lesson (SK13). */}
      {tools && onSketchbook && <button
        type="button"
        className={sketchbookOpen ? "active" : ""}
        aria-pressed={sketchbookOpen}
        onClick={onSketchbook}
      >
        <LuBookImage aria-hidden="true" />
        <span>Sketchbook</span>
      </button>}
      {/* A worksheet on this lesson's concept (D103), where it has practice problems. */}
      {tools && worksheet && <button type="button" onClick={onWorksheet}>
        <LuClipboardList aria-hidden="true" />
        <span>Worksheet</span>
      </button>}
      {onHomework && <button type="button" onClick={onHomework}>
        <LuBackpack aria-hidden="true" />
        <span>Homework</span>
      </button>}
      {tools && onNewLesson && <button type="button" className="rail-end" onClick={onNewLesson}>
        <LuFilePlus2 aria-hidden="true" />
        <span>New lesson…</span>
      </button>}
    </nav>
  );
}
