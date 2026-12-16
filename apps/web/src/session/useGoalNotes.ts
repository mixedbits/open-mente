import { useEffect, useRef, useState } from "react";
import * as api from "../api.ts";
import type { NotesPanelState } from "./useSidePanels.ts";

/** A note just added from the lesson (whether to this goal's notebook), or why it couldn't be. */
export type AddedNote = { noteId: number; here: boolean } | { error: string };

/** The goal's notebook and its notes, read again as they change, and the lesson's text they are marked in. */
export function useGoalNotes(slug: string, notes: NotesPanelState) {
  const [notebookId, setNotebookId] = useState<number | null>(null);
  /** The goal's notes: the ones made on this lesson's text are marked in it (NB6). */
  const [saved, setSaved] = useState<api.NoteSummary[]>([]);
  const lessonText = useRef<HTMLDivElement | null>(null);
  /** Counts changes made in the notes beside the lesson, so its marks are read again. */
  const [savedSeq, setSavedSeq] = useState(0);
  const [added, setAdded] = useState<AddedNote | null>(null);
  useEffect(() => {
    // (No goal yet: the page is still reading what it shows.)
    if (!slug) return;
    let live = true;
    api
      .getGoalNotebook(slug)
      .then((r) => {
        if (!live) return;
        setNotebookId(r.notebook.id);
        setSaved(r.notes);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // Read again when a note was added, and when the notes beside the lesson close (one may have been edited or deleted).
  }, [slug, notes.refresh, notes.open, savedSeq]);
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(null), 6000);
    return () => clearTimeout(t);
  }, [added]);

  return { notebookId, saved, lessonText, setSavedSeq, added, setAdded };
}
