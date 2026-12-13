import { MathText } from "../MathText.tsx";

/** Put events in order: move each one earlier or later (keyboard- and screen-reader-friendly). */
export function ChronologyInput({ events, order, onChange, disabled }: { events: string[]; order: number[]; onChange: (o: number[]) => void; disabled: boolean }) {
  const move = (pos: number, by: -1 | 1) => {
    const next = [...order];
    [next[pos], next[pos + by]] = [next[pos + by]!, next[pos]!];
    onChange(next);
  };
  return (
    <ol className="chronology" aria-label="Events, earliest first">
      {order.map((i, pos) => (
        <li key={i}>
          <span className="pos" aria-hidden="true">{pos + 1}</span>
          <span className="event"><MathText text={events[i] ?? ""} /></span>
          <span className="move">
            <button type="button" className="btn ghost small" disabled={disabled || pos === 0} aria-label={`Move "${events[i]}" earlier`} onClick={() => move(pos, -1)}>↑</button>
            <button type="button" className="btn ghost small" disabled={disabled || pos === order.length - 1} aria-label={`Move "${events[i]}" later`} onClick={() => move(pos, 1)}>↓</button>
          </span>
        </li>
      ))}
    </ol>
  );
}
