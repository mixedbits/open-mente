import type { Estimate } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { FocusBox } from "./FocusBox.tsx";

/** "New lesson…": asks before the lesson under way is thrown away, with the focus the new one is to have. */
export function NewLessonConfirm({ focusText, cost, onFocusText, onRemake, onKeep }: { focusText: string; /** What preparing a lesson takes. */ cost: Estimate | undefined; onFocusText: (text: string) => void; onRemake: () => void; onKeep: () => void }) {
  return (
    <div className="panel confirm" role="alertdialog" aria-label="Start over with a new lesson">
      <p>
        Start over with a new lesson? Answers you've already given still count toward mastery, but this lesson's explanation and remaining
        questions are thrown away and a new one is prepared.
      </p>
      <FocusBox value={focusText} onChange={onFocusText} />
      <div className="actions">
        <button type="button" className="btn" onClick={onRemake}>Make a new lesson</button>
        <ActionCost estimate={cost} />
        <button type="button" className="btn ghost" onClick={onKeep}>Keep going</button>
      </div>
    </div>
  );
}
