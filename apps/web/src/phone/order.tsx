import { MathText } from "../MathText.tsx";
import { answering, draftLabel, gradingCost, gradingLabel } from "./answering.tsx";
import type { Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";

/** An ordering as the computer takes it: each event's number, in the order chosen. */
const startOrder = (q: Question) => (q.options ?? []).map((_, i) => i).join(",");

/** One event in the order, with the buttons that move it earlier or later. */
function orderItem(q: Question, phone: PhoneState, ev: number, pos: number, all: number[]) {
  const move = (by: -1 | 1) => {
    const next = [...all];
    [next[pos], next[pos + by]] = [next[pos + by]!, next[pos]!];
    phone.setTexts((t) => ({ ...t, [q.key]: next.join(",") }));
  };
  return (
    <li key={ev}>
      <span><MathText text={q.options?.[ev] ?? ""} /></span>
      <span className="phone-order-moves">
        <button type="button" className="btn ghost small" aria-label="Earlier" disabled={pos === 0} onClick={() => move(-1)}>↑</button>
        <button type="button" className="btn ghost small" aria-label="Later" disabled={pos === all.length - 1} onClick={() => move(1)}>↓</button>
      </span>
    </li>
  );
}

/** Events to put in order: each moved up or down, and the button that sends the order as shown. */
export function orderAnswer(q: Question, phone: PhoneState) {
  const { busy, setTexts, answer } = phone;
  const { draft, value } = answering(q, phone);
  const shown = value || startOrder(q);
  const onComputer = !!draft && draft.text === shown;
  const label = gradingLabel(q, busy) ?? draftLabel(draft, "Send this order");
  return (
    <>
      <ol className="phone-order">
        {shown.split(",").map(Number).map((ev, pos, all) => orderItem(q, phone, ev, pos, all))}
      </ol>
      <div className="phone-send">
        <button
          type="button"
          className="btn"
          disabled={busy !== null || (!q.gradable && onComputer)}
          onClick={() => {
            // The order as shown, even if nothing was moved.
            if (!value) setTexts((t) => ({ ...t, [q.key]: startOrder(q) }));
            void answer(q, shown);
          }}
        >
          {label}
        </button>
        {gradingCost(q, phone)}
        {onComputer && <span className="hint" role="status">On your computer ✓</span>}
      </div>
    </>
  );
}
