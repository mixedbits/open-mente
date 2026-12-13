import { MathText } from "../MathText.tsx";
import { answering, draftLabel, gradingCost, gradingLabel } from "./answering.tsx";
import type { Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";

/** A multiple-choice question: its options, one to choose, and the button that sends the choice. */
export function choiceAnswer(q: Question, phone: PhoneState) {
  const { busy, setTexts, answer } = phone;
  const { draft, value, same } = answering(q, phone);
  const label = gradingLabel(q, busy) ?? draftLabel(draft, "Send to my computer");
  return (
    <>
      <div className="options" role="radiogroup" aria-label="Choose one">
        {(q.options ?? []).map((o, k) => (
          <label key={k} className={`option ${value === String(k) ? "selected" : ""}`}>
            <input type="radio" name={`phone-${q.key}`} checked={value === String(k)} onChange={() => setTexts((t) => ({ ...t, [q.key]: String(k) }))} />
            <span className="dot" aria-hidden="true" />
            <span className="option-label"><MathText text={o} /></span>
          </label>
        ))}
      </div>
      <div className="phone-send">
        <button type="button" className="btn" disabled={busy !== null || (!q.gradable && same) || !value} onClick={() => void answer(q)}>{label}</button>
        {gradingCost(q, phone)}
        {same && <span className="hint" role="status">On your computer ✓</span>}
      </div>
    </>
  );
}
