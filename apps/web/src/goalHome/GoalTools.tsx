import { useEffect, useState } from "react";
import { LuClipboardList, LuMessageCircleQuestion, LuNotebookPen } from "react-icons/lu";
import * as api from "../api.ts";
import type { GoalSummary } from "../api.ts";
import { GoalTutor } from "../GoalTutor.tsx";
import { PanelResizer, useLessonPanel } from "../LessonPanel.tsx";
import { NotebookPane } from "../Notebooks.tsx";
import { WorksheetMaker } from "../Worksheets.tsx";

/** The tools in the strip down the page's right edge: which is open, the goal's notebook, and the panel they open in. */
export function useGoalTools(goal: GoalSummary["goal"], hasTutor: boolean) {
  const [tutorOpen, setTutorOpen] = useState(false);
  // The goal's notebook, beside its page as beside its lessons: the same notes.
  const [notesOpen, setNotesOpen] = useState(false);
  const [notebookId, setNotebookId] = useState<number | null>(null);
  useEffect(() => {
    if (!hasTutor) return; // no tool strip (a space, a plan not yet approved): nothing to open it from
    let live = true;
    api
      .getGoalNotebook(goal.slug)
      .then((r) => live && setNotebookId(r.notebook.id))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [goal.slug, hasTutor]);
  const notesShown = hasTutor && notesOpen && notebookId !== null;
  const tutorPanel = useLessonPanel(hasTutor && (tutorOpen || notesShown));
  // Read the page's worksheets again after one is deleted in the Worksheets dialog (WS7).
  const [sheetsRead, setSheetsRead] = useState(0);
  const [makingSheet, setMakingSheet] = useState(false);
  return { tutorOpen, setTutorOpen, notesOpen, setNotesOpen, notebookId, notesShown, tutorPanel, sheetsRead, setSheetsRead, makingSheet, setMakingSheet };
}

type Tools = ReturnType<typeof useGoalTools>;
type SheetConcept = { id: string; title: string };

function ToolRail({ tools, sheetConcepts }: { tools: Tools; sheetConcepts: SheetConcept[] }) {
  const { tutorOpen, setTutorOpen, notesOpen, setNotesOpen, notebookId, setMakingSheet } = tools;
  return (
    <nav className="lesson-rail" aria-label="Tools for this goal">
      <button
        type="button"
        className={tutorOpen ? "active" : ""}
        aria-pressed={tutorOpen}
        onClick={() => {
          setNotesOpen(false);
          setTutorOpen(!tutorOpen);
        }}
      >
        <LuMessageCircleQuestion aria-hidden="true" />
        <span>Ask the tutor</span>
      </button>
      {notebookId !== null && (
        <button
          type="button"
          className={notesOpen ? "active" : ""}
          aria-pressed={notesOpen}
          onClick={() => {
            setTutorOpen(false);
            setNotesOpen(!notesOpen);
          }}
        >
          <LuNotebookPen aria-hidden="true" />
          <span>Notes</span>
        </button>
      )}
      {sheetConcepts.length > 0 && (
        <button type="button" onClick={() => setMakingSheet(true)}>
          <LuClipboardList aria-hidden="true" />
          <span>Worksheet</span>
        </button>
      )}
    </nav>
  );
}

function NotesDrawer({ tools }: { tools: Tools }) {
  const { notebookId, setNotesOpen } = tools;
  return (
    <aside className="tutor notes-drawer" aria-label="Notes">
      <div className="head-row">
        <h2>Notes</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => setNotesOpen(false)}>×</button>
      </div>
      <div className="notes-drawer-body">
        <NotebookPane
          notebookId={notebookId!}
          compact
          footer
          onShow={(note) =>
            note.origin?.kind === "session" ? "That passage is in a lesson: open the lesson to see it." : "That passage is in a document: open it from the Notebooks page or the goal's resources."
          }
        />
      </div>
    </aside>
  );
}

interface Props {
  goal: GoalSummary["goal"];
  tools: Tools;
  /** Concepts that can be on a worksheet (D103). */
  sheetConcepts: SheetConcept[];
  onWorksheet: (id: string) => void;
  onChanged: () => void;
  /** A worksheet was put in the queue (WQ1): the note at the bottom of the window reads it again. */
  onQueued?: (() => void) | undefined;
}

export function GoalTools({ goal, tools, sheetConcepts, onWorksheet, onChanged, onQueued }: Props) {
  const { tutorOpen, setTutorOpen, notesShown, tutorPanel, makingSheet, setMakingSheet, setSheetsRead } = tools;
  return (
    <>
      <ToolRail tools={tools} sheetConcepts={sheetConcepts} />
      {makingSheet && <WorksheetMaker slug={goal.slug} concepts={sheetConcepts} onOpen={onWorksheet} onClose={() => setMakingSheet(false)} onDeleted={() => setSheetsRead((n) => n + 1)} onQueued={onQueued} />}
      {(tutorOpen || notesShown) && <PanelResizer {...tutorPanel} />}
      {notesShown && <NotesDrawer tools={tools} />}
      {/* Hidden, not removed, when closed: a question half typed stays as it was. */}
      <aside className="tutor" hidden={!tutorOpen} aria-label="Ask the tutor">
        <div className="head-row">
          <h2>Ask the tutor</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setTutorOpen(false)}>×</button>
        </div>
        <GoalTutor slug={goal.slug} open={tutorOpen} onChanged={onChanged} />
      </aside>
    </>
  );
}
