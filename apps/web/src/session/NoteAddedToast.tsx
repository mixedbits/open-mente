import type { AddedNote } from "./useGoalNotes.ts";

/** A passage was added to a notebook (or couldn't be): said for a few seconds, with a way to open the note. */
export function NoteAddedToast({ added, onOpen }: { added: AddedNote; onOpen: (noteId: number) => void }) {
  return (
    <div className="toast note-added" role="status">
      {"error" in added ? (
        <span className="error-text">Couldn't add it to your notebook: {added.error}</span>
      ) : (
        <>
          <span className="toast-text"><strong>Added to your notebook</strong></span>
          <button
            type="button"
            hidden={!added.here}
            className="btn ghost small"
            onClick={() => onOpen(added.noteId)}
          >
            Open
          </button>
        </>
      )}
    </div>
  );
}
