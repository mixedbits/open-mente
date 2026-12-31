import type { Slot } from "./api.ts";
import { lengthLabel, overlaps } from "./studyPlan.ts";

// Monday-first for display; values are JS weekdays (0 = Sunday).
const DAYS = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 0, label: "Sunday" },
];

/** When the learner can study: a day, a start and any length in minutes. A length being typed can be NaN (see `validSlot`). */
export function StudyTimes({ slots, onChange }: { slots: readonly Slot[]; onChange: (slots: Slot[]) => void }) {
  const update = (i: number, patch: Partial<Slot>) => onChange(slots.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <>
      <ul className="slots" role="list">
        {slots.map((s, i) => (
          <li key={i}>
            <select aria-label="Day" value={s.weekday} onChange={(e) => update(i, { weekday: Number(e.target.value) })}>
              {DAYS.map((d) => (
                <option key={d.value} value={d.value}>{d.label}</option>
              ))}
            </select>
            <input aria-label="Start time" type="time" value={s.start} required onChange={(e) => update(i, { start: e.target.value })} />
            <span className="slot-length">
              <input
                aria-label="Length in minutes"
                type="number"
                min={5}
                max={720}
                step={5}
                required
                value={Number.isNaN(s.minutes) ? "" : s.minutes}
                onChange={(e) => update(i, { minutes: e.target.valueAsNumber })}
              />
              <span className="hint">min{lengthLabel(s.minutes) && ` · ${lengthLabel(s.minutes)}`}</span>
            </span>
            <button type="button" className="icon-btn" aria-label="Remove this study time" title="Remove" onClick={() => onChange(slots.filter((_, j) => j !== i))}>
              ×
            </button>
            {overlaps(slots, i) && <span className="hint slot-overlap">Overlaps another study time that day</span>}
          </li>
        ))}
      </ul>
      <button type="button" className="btn secondary small slot-add" disabled={slots.length >= 28} onClick={() => onChange([...slots, { weekday: 6, start: "10:00", minutes: 60 }])}>
        + Add a time
      </button>
    </>
  );
}
