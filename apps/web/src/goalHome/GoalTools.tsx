import { readWidget } from "@openmente/plugin-sdk";
import { useEffect, useState } from "react";
import { LuBackpack, LuBookImage, LuGamepad2, LuClipboardList, LuMessageCircleQuestion, LuNotebookPen } from "react-icons/lu";
import * as api from "../api.ts";
import type { GoalSummary } from "../api.ts";
import { GoalTutor } from "../GoalTutor.tsx";
import { HomeworkModal } from "../Homework.tsx";
import { PanelResizer, useLessonPanel } from "../LessonPanel.tsx";
import { NotebookPane } from "../Notebooks.tsx";
import { IsStarted, PluginWidget } from "../PluginWidget.tsx";
import { Sketchbook, type DrawnEntry, type SketchLink } from "../Sketchbook.tsx";
import { WorksheetMaker } from "../Worksheets.tsx";

/** The tools in the strip down the page's right edge: which is open, the goal's notebook, and the panel they open in. */
export function useGoalTools(goal: GoalSummary["goal"], hasTutor: boolean, start?: { assignmentId?: number | null } | null) {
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
  // The sketches the tutors drew for the goal (SK8).
  const [sketchbookOpen, setSketchbookOpen] = useState(false);
  const panelShown = tutorOpen || notesShown || sketchbookOpen;
  const tutorPanel = useLessonPanel(hasTutor && panelShown);
  // Read the page's worksheets again after one is deleted in the Worksheets dialog (WS7).
  const [sheetsRead, setSheetsRead] = useState(0);
  const [makingSheet, setMakingSheet] = useState(false);
  const [homeworkOpen, setHomeworkOpen] = useState(start?.assignmentId != null);
  const homeworkStartId = start?.assignmentId ?? null;
  // What plugins have to open from here (a game of chess).
  const [starts, setStarts] = useState<api.PluginStart[]>([]);
  const [started, setStarted] = useState<api.PluginStart | null>(null);
  const [pluginsAdded, setPluginsAdded] = useState(0);
  useEffect(() => setStarted(null), [goal.slug]);
  useEffect(() => {
    if (!hasTutor) return;
    let live = true;
    setStarts([]);
    api.pluginStarts(goal.slug).then((found) => live && setStarts(found), () => undefined);
    return () => {
      live = false;
    };
  }, [goal.slug, hasTutor, pluginsAdded]);
  return { pluginAdded: () => setPluginsAdded((n) => n + 1), starts, started, setStarted, homeworkOpen, setHomeworkOpen, homeworkStartId, tutorOpen, setTutorOpen, notesOpen, setNotesOpen, notebookId, notesShown, sketchbookOpen, setSketchbookOpen, panelShown, tutorPanel, sheetsRead, setSheetsRead, makingSheet, setMakingSheet };
}

type Tools = ReturnType<typeof useGoalTools>;
type SheetConcept = { id: string; title: string };

function ToolRail({ tools, sheetConcepts, homework }: { tools: Tools; sheetConcepts: SheetConcept[]; homework: boolean }) {
  const { tutorOpen, setTutorOpen, notesOpen, setNotesOpen, notebookId, sketchbookOpen, setSketchbookOpen, setMakingSheet } = tools;
  return (
    <nav className="lesson-rail" aria-label="Tools for this goal">
      <button
        type="button"
        className={tutorOpen ? "active" : ""}
        aria-pressed={tutorOpen}
        onClick={() => {
          setNotesOpen(false);
          setSketchbookOpen(false);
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
            setSketchbookOpen(false);
            setNotesOpen(!notesOpen);
          }}
        >
          <LuNotebookPen aria-hidden="true" />
          <span>Notes</span>
        </button>
      )}
      <button
        type="button"
        className={sketchbookOpen ? "active" : ""}
        aria-pressed={sketchbookOpen}
        onClick={() => {
          setTutorOpen(false);
          setNotesOpen(false);
          setSketchbookOpen(!sketchbookOpen);
        }}
      >
        <LuBookImage aria-hidden="true" />
        <span>Sketchbook</span>
      </button>
      {sheetConcepts.length > 0 && (
        <button type="button" onClick={() => setMakingSheet(true)}>
          <LuClipboardList aria-hidden="true" />
          <span>Worksheet</span>
        </button>
      )}
      {homework && (
        <button type="button" onClick={() => tools.setHomeworkOpen(true)}>
          <LuBackpack aria-hidden="true" />
          <span>Homework</span>
        </button>
      )}
      {tools.starts.map((start) => (
        <button key={start.plugin} type="button" className={tools.started?.plugin === start.plugin ? "active" : ""} aria-current={tools.started?.plugin === start.plugin ? "page" : undefined} onClick={() => tools.setStarted(start)}>
          <LuGamepad2 aria-hidden="true" />
          <span>{start.label}</span>
        </button>
      ))}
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

/** The Sketchbook beside the goal's page (SK8): a sketch links to the goal's conversation, or to the finished lesson it was drawn in. */
function SketchbookDrawer({ goal, tools, onReadLesson }: { goal: GoalSummary["goal"]; tools: Tools; onReadLesson: ((sessionId: string) => void) | undefined }) {
  const { setSketchbookOpen, setTutorOpen } = tools;
  // Offered only while the reply, or the finished lesson, is still there.
  const linkTo = ({ from }: DrawnEntry): SketchLink | null => {
    if (from.kind === "goal") {
      return {
        label: "Go to the conversation",
        go: () => {
          setSketchbookOpen(false);
          setTutorOpen(true);
        },
      };
    }
    const sessionId = from.kind === "lesson" ? from.sessionId : null;
    if (sessionId && onReadLesson) return { label: "Read the lesson", go: () => onReadLesson(sessionId) };
    return null;
  };
  return (
    <aside className="tutor notes-drawer" aria-label="Sketchbook">
      <div className="head-row">
        <h2>Sketchbook</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => setSketchbookOpen(false)}>×</button>
      </div>
      <div className="notes-drawer-body">
        <Sketchbook slug={goal.slug} linkTo={linkTo} />
      </div>
    </aside>
  );
}

/**
 * A plugin's figure on a page of its own (a game of chess), in place of the goal's: a dialog could be closed by a slip of
 * the hand, and would cover the tutor, who can be asked about it beside it.
 */
export function StartedFigure({ goal, start, onBack }: { goal: GoalSummary["goal"]; start: api.PluginStart; onBack: () => void }) {
  return (
    <>
      <button type="button" className="btn ghost small started-back" onClick={onBack}>← {goal.statement}</button>
      <h1>{start.label}</h1>
      <IsStarted.Provider value>
        <PluginWidget block={start.block} widget={readWidget(start.block)!} />
      </IsStarted.Provider>
      <p className="hint">Saved as you go: leave when you like, and it is here as you left it.</p>
    </>
  );
}

interface Props {
  goal: GoalSummary["goal"];
  tools: Tools;
  /** Concepts that can be on a worksheet (D103). */
  sheetConcepts: SheetConcept[];
  onWorksheet: (id: string) => void;
  /** The lessons homework can be for (HW1a); none where the goal has no homework. */
  homework: SheetConcept[];
  onChanged: () => void;
  /** A worksheet was put in the queue (WQ1): the note at the bottom of the window reads it again. */
  onQueued?: (() => void) | undefined;
  /** Read a finished lesson again: where a sketch in the Sketchbook was drawn. */
  onReadLesson?: ((sessionId: string) => void) | undefined;
}

export function GoalTools({ goal, tools, sheetConcepts, homework, onWorksheet, onChanged, onQueued, onReadLesson }: Props) {
  const { tutorOpen, setTutorOpen, notesShown, sketchbookOpen, panelShown, tutorPanel, makingSheet, setMakingSheet, setSheetsRead } = tools;
  return (
    <>
      <ToolRail tools={tools} sheetConcepts={sheetConcepts} homework={homework.length > 0} />
      {homework.length > 0 && <HomeworkModal key={goal.slug} open={tools.homeworkOpen} slug={goal.slug} lessons={homework} initialAssignmentId={tools.homeworkStartId} onClose={() => tools.setHomeworkOpen(false)} />}
      {makingSheet && <WorksheetMaker slug={goal.slug} concepts={sheetConcepts} onOpen={onWorksheet} onClose={() => setMakingSheet(false)} onDeleted={() => setSheetsRead((n) => n + 1)} onQueued={onQueued} />}
      {panelShown && <PanelResizer {...tutorPanel} />}
      {notesShown && <NotesDrawer tools={tools} />}
      {sketchbookOpen && <SketchbookDrawer goal={goal} tools={tools} onReadLesson={onReadLesson} />}
      {/* Hidden, not removed, when closed: a question half typed stays as it was. */}
      <aside className="tutor" hidden={!tutorOpen} aria-label="Ask the tutor">
        <div className="head-row">
          <h2>Ask the tutor</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setTutorOpen(false)}>×</button>
        </div>
        <GoalTutor slug={goal.slug} open={tutorOpen} beside={tools.started?.block} onChanged={onChanged} />
      </aside>
    </>
  );
}
