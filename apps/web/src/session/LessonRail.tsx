import { LuChartSpline, LuClipboardList, LuMessageCircleQuestion, LuNotebookPen } from "react-icons/lu";

/** The lesson's tools, in a strip down the side: each with its icon and name. */
export function LessonRail({ tools, tutor = true, label = "Lesson tools", notebookId, worksheet, tutorOpen, notesOpen, graphOpen, onTutor, onNotes, onGraph, onWorksheet }: {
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
  onTutor: () => void;
  onNotes: () => void;
  onGraph: () => void;
  onWorksheet: () => void;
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
      {/* A worksheet on this lesson's concept (D103), where it has practice problems. */}
      {tools && worksheet && <button type="button" onClick={onWorksheet}>
        <LuClipboardList aria-hidden="true" />
        <span>Worksheet</span>
      </button>}
    </nav>
  );
}
