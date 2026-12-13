import { oneFormula, type Picked } from "./useHighlight.ts";

/** The buttons offered by a selection in the session's text: ask the tutor about it, note it, report it, graph it. */
export function SelectionButtons({ pick, notebookId, noting, canReport, onAsk, onNote, onReport, onGraph }: {
  pick: Picked;
  /** The goal's notebook, once it is read: a passage can be noted in it. */
  notebookId: number | null;
  /** A passage is already being noted. */
  noting: boolean;
  /** The selection is in the lesson's own text, and no passage is being reported already. */
  canReport: boolean;
  onAsk: (pick: Picked) => void;
  onNote: (pick: Picked) => void;
  onReport: (pick: Picked) => void;
  onGraph: (pick: Picked) => void;
}) {
  return (
    <div
      className="ask-selection"
      style={{ left: pick.x, top: pick.y }}
      // Keep the selection while a button is pressed (mouse and touch).
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className="btn small"
        onClick={() => onAsk(pick)}
      >
        Ask the tutor
      </button>
      {notebookId && !noting && (
        <button
          type="button"
          className="btn secondary small"
          onClick={() => onNote(pick)}
        >
          Add note
        </button>
      )}
      {canReport && (
        <button
          type="button"
          className="btn secondary small"
          title="Something wrong here? Your tutor checks it and corrects the explanation if you're right."
          onClick={() => onReport(pick)}
        >
          Report a problem
        </button>
      )}
      {oneFormula(pick.text) && (
        <button
          type="button"
          className="btn secondary small"
          title="Draw this formula, here on your computer"
          onClick={() => onGraph(pick)}
        >
          Graph it
        </button>
      )}
    </div>
  );
}
