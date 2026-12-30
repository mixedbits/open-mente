import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { CalendarClass, CalendarPreview, Slot } from "./api.ts";
import { addDays, defaultMoveTime, formatDateShort, todayInTimezone } from "./calendarPage.ts";
import { Modal } from "./Modal.tsx";

function dayList(days: CalendarClass["days"]): string {
  return days
    .map((d) => `${formatDateShort(d.date)}${d.start ? ` ${d.start}` : ""}`)
    .join(", ");
}

/**
 * Moving a class (CAL3, CAL11): pick a day, a start time and a length (even on a day with study time),
 * see what else would move and what it would break, then keep it. "Plan it for me" lets the study times
 * plan it again.
 */
export function MoveDialog({
  cls,
  slots,
  timezone,
  range,
  initialDate,
  initialStart,
  initialMinutes,
  autoPreview,
  onClose,
  onMoved,
}: {
  cls: CalendarClass;
  slots: readonly Slot[];
  timezone: string;
  range: { from: string; to: string };
  initialDate: string;
  /** A dropped start time (HH:MM) and length: win over the class's defaults. */
  initialStart?: string | undefined;
  initialMinutes?: number | undefined;
  autoPreview: boolean;
  onClose: () => void;
  onMoved: () => void;
}) {
  const today = todayInTimezone(timezone);
  const firstDate = initialDate || cls.chosen?.date || cls.days[0]?.date || today;
  const defaults = defaultMoveTime(cls, slots, firstDate);
  const [date, setDate] = useState(firstDate);
  const [start, setStart] = useState(initialStart ?? defaults.start);
  const [minutes, setMinutes] = useState(String(initialMinutes ?? defaults.minutes));
  const [preview, setPreview] = useState<CalendarPreview | null>(null);
  const [previewFor, setPreviewFor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const conceptId = cls.conceptId;
  if (!conceptId) return null;
  const minutesNum = Number(minutes);
  const validTime =
    /^([01]\d|2[0-3]):[0-5]\d$/.test(start) && Number.isInteger(minutesNum) && minutesNum >= 5 && minutesNum <= 720;
  const keyOf = (d: string, s: string, m: string) => `${d}|${s}|${m}`;
  const key = keyOf(date, start, minutes);
  const current = preview && previewFor === key ? preview : null;

  useEffect(() => {
    setPreview(null);
    setPreviewFor(null);
    setError(null);
  }, [date, start, minutes]);

  const runPreview = async (forKey = key, d = date, s = start, m = minutes) => {
    const length = Number(m);
    if (!d || d < today) {
      setError("Choose today or a later day.");
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s) || !Number.isInteger(length) || length < 5 || length > 720) {
      setError("Choose a start time and a length of 5 to 720 minutes.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const changes = { chosen: { [conceptId]: { date: d, start: s, minutes: length } } };
      const from = range.from <= d ? range.from : d;
      const to = range.to >= addDays(d, 30) ? range.to : addDays(d, 30);
      const r = await api.previewCalendar(from, to, changes);
      setPreview(r.preview);
      setPreviewFor(forKey);
    } catch (e) {
      setError((e as Error).message);
      setPreview(null);
      setPreviewFor(null);
    } finally {
      setLoading(false);
    }
  };

  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !autoPreview || !initialDate) return;
    autoRan.current = true;
    // Never auto-preview a day that has already passed (a drag should not open straight into an error).
    if (initialDate < today) return;
    void runPreview(key, date, start, minutes);
  }, []);

  const refused = current?.breaks.some((b) => b.kind === "refused") ?? false;

  const save = async () => {
    if (!current || refused || !date || !validTime) return;
    setSaving(true);
    setError(null);
    try {
      await api.setChosenDay(conceptId, { date, start, minutes: minutesNum });
      onMoved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.clearChosenDay(conceptId);
      onMoved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Move “${cls.title}”`} onClose={onClose} busy={saving}>
      <div className="calendar-move">
        <p className="muted">
          Give this class a day of your own. The rest of your classes are planned around it; due dates and the roadmap’s order don’t change.
        </p>
        <div className="calendar-move-fields">
          <label className="field">
            <span>Day</span>
            <input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Start time</span>
            <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="field">
            <span>Length (minutes)</span>
            <input type="number" min={5} max={720} step={5} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </label>
        </div>
        {!validTime && <p className="hint">Choose a start time and a length of 5 to 720 minutes.</p>}
        <div className="actions">
          <button type="button" className="btn secondary small" disabled={!validTime || loading || saving || !date} onClick={() => void runPreview()}>
            {loading ? "Checking…" : "See what changes"}
          </button>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        {current && (
          <div className="calendar-move-preview" aria-live="polite">
            {refused && (
              <p className="calendar-move-break refused">
                This goal is strict: that day is before what this lesson builds on ends, so the move is refused.
              </p>
            )}
            <div>
              <h3>Other classes that would move</h3>
              {current.moved.filter((m) => m.conceptId !== conceptId).length === 0 ? (
                <p className="hint">No other class moves.</p>
              ) : (
                <ul className="calendar-move-list">
                  {current.moved
                    .filter((m) => m.conceptId !== conceptId)
                    .map((m) => (
                      <li key={m.conceptId}>
                        <strong>{m.title}</strong> <span className="muted">({m.goalStatement})</span>
                        <span className="hint">
                          {dayList(m.from)} → {dayList(m.to)}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </div>
            {current.breaks.length > 0 && (
              <div>
                <h3>What this breaks</h3>
                <ul className="calendar-move-breaks">
                  {current.breaks.map((b, i) => (
                    <li key={`${b.kind}:${b.date ?? ""}:${i}`} className={b.kind === "refused" ? "refused" : ""}>{b.message}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="actions">
              <button type="button" className="btn" disabled={refused || saving} onClick={() => void save()}>
                {saving ? "Moving…" : "Move it here"}
              </button>
              <button type="button" className="btn secondary" disabled={saving} onClick={onClose}>Cancel</button>
              {cls.chosen && (
                <button type="button" className="btn ghost" disabled={saving} onClick={() => void clear()}>Plan it for me</button>
              )}
            </div>
          </div>
        )}
        {!current && cls.chosen && (
          <div className="actions">
            <button type="button" className="btn ghost" disabled={saving} onClick={() => void clear()}>Plan it for me</button>
            <button type="button" className="btn secondary" disabled={saving} onClick={onClose}>Cancel</button>
          </div>
        )}
        {!current && !cls.chosen && (
          <div className="actions">
            <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
          </div>
        )}
        {date && date >= today && validTime && !current && !loading && <p className="hint">Choose “See what changes” to see what would move.</p>}
      </div>
    </Modal>
  );
}
