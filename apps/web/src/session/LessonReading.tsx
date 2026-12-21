import { Reader } from "../Reader.tsx";

/**
 * One of the lesson's resources, read in the lesson's column in place of its text (RL1a, D171), as a research space
 * shows it: Reader or Original, highlights into the goal's notebook, and a selection taken to the tutor beside it.
 */
export function LessonReading({ source, askCost, onAsk, onPlace, onNoted, onOpenNote, onBack, onNotebooks }: {
  source: { id: number; title: string };
  /** What a question to the tutor costs, on Explain simply, which asks at once. */
  askCost: string | null;
  onAsk: (text: string, explain: boolean) => void;
  /** Where the learner is in the copy: the block at the top of the view (null on the original). */
  onPlace: (block: number | null) => void;
  onNoted: () => void;
  onOpenNote: (noteId: number) => void;
  onBack: () => void;
  onNotebooks: () => void;
}) {
  return (
    <div className="lesson-reading">
      <div className="head-row">
        <button type="button" className="btn ghost small" onClick={onBack}>← Back to the lesson</button>
        <span className="muted">Reading for this lesson, with your tutor beside it</span>
      </div>
      <Reader key={source.id} sourceId={source.id} embedded askCost={askCost} onAsk={onAsk} onPlace={onPlace} onNoted={onNoted} onOpenNote={onOpenNote} onBack={onBack} onNotebooks={onNotebooks} />
    </div>
  );
}
