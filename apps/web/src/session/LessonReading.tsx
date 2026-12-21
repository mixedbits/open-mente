import { Reader } from "../Reader.tsx";

/**
 * One of the lesson's resources, read in the lesson's column in place of its text (RL1a, D171), as a research space
 * shows it: Reader or Original, highlights into the goal's notebook, and a selection taken to the tutor beside it.
 */
export function LessonReading({ guided = false, source, find, askCost, onAsk, onPlace, onPage, onNoted, onOpenNote, onBack, onNotebooks }: {
  /** A guided lesson's reading (GU1b): it is the lesson, so there is no lesson to go back to. */
  guided?: boolean;
  /** Where to look (its locator) opens it at that heading; `find`, a quote of the tutor's, at those words, again with each `seq` (RL1b). */
  source: { id: number; title: string; locator: string | null };
  find: { quote: string; seq: number } | null;
  /** What a question to the tutor costs, on Explain simply, which asks at once. */
  askCost: string | null;
  onAsk: (text: string, explain: boolean) => void;
  /** Where the learner is in the copy: the block at the top of the view (null on the original). */
  onPlace: (block: number | null) => void;
  /** A course PDF shown as its pages (GU1a): the page at the top of the view. */
  onPage: (page: number | null) => void;
  onNoted: () => void;
  onOpenNote: (noteId: number) => void;
  onBack: () => void;
  onNotebooks: () => void;
}) {
  return (
    <div className="lesson-reading">
      {!guided && (
        <div className="head-row">
          <button type="button" className="btn ghost small" onClick={onBack}>← Back to the lesson</button>
          <span className="muted">Reading for this lesson, with your tutor beside it</span>
        </div>
      )}
      <Reader key={source.id} sourceId={source.id} heading={source.locator} find={find?.quote ?? null} goto={find ? { block: null, seq: find.seq } : null} embedded askCost={askCost} onAsk={onAsk} onPlace={onPlace} onPage={onPage} onNoted={onNoted} onOpenNote={onOpenNote} onBack={onBack} onNotebooks={onNotebooks} />
    </div>
  );
}
