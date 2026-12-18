import { lazy, Suspense } from "react";
import type { NoteSummary } from "../api.ts";
import { NotebookPane } from "../Notebooks.tsx";
import { Sketchbook, type DrawnEntry, type SketchLink } from "../Sketchbook.tsx";
import type { SketchReply } from "../TutorDrawer.tsx";
import type { GraphPanelState, NotesPanelState } from "./useSidePanels.ts";

// Graphs (GR1) need a math parser and a plotting library: loaded when the panel is first opened.
const GraphPanel = lazy(() => import("../Graph.tsx").then((m) => ({ default: m.GraphPanel })));

/** The goal's notebook, docked beside the lesson. */
export function NotesDrawer({ notebookId, notes, notFound, onClose, onChanged, onShow }: {
  notebookId: number;
  notes: NotesPanelState;
  /** Notes whose passage is no longer in the explanation. */
  notFound: number[];
  onClose: () => void;
  /** A note was added, edited or deleted in the panel. */
  onChanged: () => void;
  /** Show the passage a note was made on; what is returned is said to the learner when it can't be shown. */
  onShow: (note: NoteSummary) => string | void;
}) {
  return (
    <aside className="tutor notes-drawer" aria-label="Notes">
      <div className="head-row">
        <h2>Notes</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="notes-drawer-body">
        <NotebookPane
          notebookId={notebookId}
          openNoteId={notes.noteId}
          openSeq={notes.openSeq}
          refresh={notes.refresh}
          compact
          footer
          onChanged={onChanged}
          notFound={new Set(notFound)}
          onShow={onShow}
        />
      </div>
    </aside>
  );
}

/** The graph, docked beside the lesson. */
export function GraphDrawer({ graph, onClose, keep, onAsk }: { graph: GraphPanelState; onClose: () => void; keep?: { slug: string; sessionId: string | null }; onAsk?: (block: string, now: NonNullable<GraphPanelState["view"]> & { text: string }) => void }) {
  return (
    <aside className="tutor graph-drawer" aria-label="Graph">
      <div className="head-row">
        <h2>Graph</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <Suspense fallback={<p className="hint">Loading…</p>}>
        <GraphPanel start={graph.start} startSeq={graph.seq} {...(graph.view ? { startView: graph.view } : {})} {...(keep ? { keep } : {})} {...(onAsk ? { onAsk } : {})} />
      </Suspense>
    </aside>
  );
}

/**
 * The sketches the tutor drew in this lesson (SK13), docked beside it: the goal's Sketchbook, kept to this lesson. Each
 * goes back to the reply it was drawn in, while that is still in the conversation.
 */
export function SketchbookDrawer({ slug, sessionId, onClose, onGoToReply }: { slug: string; sessionId: string; onClose: () => void; onGoToReply: (sketch: SketchReply) => void }) {
  const linkTo = (entry: DrawnEntry): SketchLink | null => {
    if (entry.from.kind !== "lesson") return null;
    const sketch = { messageId: entry.from.messageId, block: entry.block, at: entry.at };
    return { label: "Go to the conversation", go: () => onGoToReply(sketch) };
  };
  return (
    <aside className="tutor notes-drawer" aria-label="Sketchbook">
      <div className="head-row">
        <h2>Sketchbook</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="notes-drawer-body">
        <Sketchbook slug={slug} sessionId={sessionId} linkTo={linkTo} />
      </div>
    </aside>
  );
}
