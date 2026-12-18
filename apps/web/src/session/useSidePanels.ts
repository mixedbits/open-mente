import { useState } from "react";
import type { SketchReply } from "../TutorDrawer.tsx";

export interface GraphPanelState {
  open: boolean;
  start: string;
  seq: number;
  /** The range and sliders to start from with it (a graph asked about, to come back to, GC6). */
  view?: { range: { min: number; max: number }; sliders: Record<string, { value: number; min: number; max: number; step: number }> };
}
export interface NotesPanelState { open: boolean; noteId: number | null; openSeq: number; refresh: number }

/** The panels docked beside the lesson (the tutor, the graph, the notes, the lesson's Sketchbook), one at a time. */
export function useSidePanels() {
  const [tutorOpen, setTutorOpen] = useState(false);
  /** The sketches the tutor drew in this lesson (SK13). */
  const [sketchbookOpen, setSketchbookOpen] = useState(false);
  /** A reply the tutor is asked to show, by a sketch it drew (from the lesson's Sketchbook). */
  const [reveal, setReveal] = useState<(SketchReply & { seq: number }) | null>(null);
  /** The graph drawer: open, and a formula chosen in the lesson to start from. */
  const [graph, setGraph] = useState<GraphPanelState>({ open: false, start: "", seq: 0 });
  // The goal's notebook beside the session (NB1): write notes while studying; a highlight can be
  // added as a quote card. One side panel at a time: the notes or the tutor.
  // `openSeq` asks the panel to open `noteId`; `refresh` asks it to re-read its list. Neither remounts it,
  // so a note being written stays open.
  const [notes, setNotes] = useState<NotesPanelState>({ open: false, noteId: null, openSeq: 0, refresh: 0 });

  /** Open the tutor, in place of the notes or the graph. */
  function showTutor() {
    setSketchbookOpen(false);
    setNotes((n) => ({ ...n, open: false }));
    setGraph((g) => ({ ...g, open: false }));
    setTutorOpen(true);
  }
  function toggleTutor() {
    setSketchbookOpen(false);
    setNotes((n) => ({ ...n, open: false }));
    setGraph((g) => ({ ...g, open: false }));
    setTutorOpen(!tutorOpen);
  }
  function toggleNotes() {
    setSketchbookOpen(false);
    setTutorOpen(false);
    setGraph((g) => ({ ...g, open: false }));
    setNotes((n) => ({ ...n, open: !n.open }));
  }
  function toggleGraph() {
    setSketchbookOpen(false);
    setTutorOpen(false);
    setNotes((n) => ({ ...n, open: false }));
    setGraph((g) => ({ ...g, open: !g.open }));
  }
  /** Open a note in the notes beside the lesson. */
  function openNote(noteId: number) {
    setSketchbookOpen(false);
    setTutorOpen(false);
    setGraph((g) => ({ ...g, open: false }));
    setNotes((n) => ({ open: true, noteId, openSeq: n.openSeq + 1, refresh: n.refresh }));
  }
  /** Open a note that was just added: the notes' list is read again, so it is in it. */
  function openAddedNote(noteId: number) {
    setSketchbookOpen(false);
    setTutorOpen(false);
    setGraph((g) => ({ ...g, open: false }));
    setNotes((n) => ({ open: true, noteId, openSeq: n.openSeq + 1, refresh: n.refresh + 1 }));
  }
  function toggleSketchbook() {
    setTutorOpen(false);
    setNotes((n) => ({ ...n, open: false }));
    setGraph((g) => ({ ...g, open: false }));
    setSketchbookOpen(!sketchbookOpen);
  }
  /** Open the tutor at the reply that drew a sketch (the lesson's Sketchbook's link, SK13). */
  function showReplyWith(sketch: SketchReply) {
    showTutor();
    setReveal((r) => ({ ...sketch, seq: (r?.seq ?? 0) + 1 }));
  }
  return { tutorOpen, setTutorOpen, graph, setGraph, notes, setNotes, sketchbookOpen, setSketchbookOpen, reveal, showTutor, toggleTutor, toggleNotes, toggleGraph, toggleSketchbook, showReplyWith, openNote, openAddedNote };
}
