import { useEffect, useMemo, useState, type CSSProperties } from "react";
import * as api from "./api.ts";
import type { CourseLoad, Goal, Slot } from "./api.ts";
import { goalColors } from "./calendarPage.ts";
import { Modal } from "./Modal.tsx";
import { StudyTimes } from "./StudyTimes.tsx";
import { finishShift, hoursLabel, planHours, shareHours, slotHours, validSlot } from "./studyPlan.ts";

/**
 * Study time and course load in one place (CAL14): change when you study and every course's hours follow; change one
 * course's hours and the others share the rest. When each course would be done is shown before anything is kept.
 */
export function StudyPlanDialog({ goals, onClose, onSaved }: { goals: readonly Goal[]; onClose: () => void; onSaved: (slots: Slot[]) => void }) {
  const [saved, setSaved] = useState<{ slots: Slot[]; courses: CourseLoad[] } | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  /** Hours typed for a course, as typed. The others share what these leave. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [paused, setPaused] = useState<ReadonlySet<string>>(new Set());
  /** Once something was changed the courses are shared out again; until then they are shown as they are. */
  const [share, setShare] = useState(false);
  /** What the change would do; no courses: it couldn't be worked out. */
  const [after, setAfter] = useState<{ for: string; courses: CourseLoad[] | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .getStudyPlan()
      .then((r) => {
        if (!live) return;
        setSaved(r);
        setSlots(r.slots);
        setPaused(new Set(r.courses.filter((c) => c.paused).map((c) => c.goalId)));
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, []);

  const courses = saved?.courses ?? [];
  const total = slotHours(slots);
  const hours = useMemo(() => {
    const own = Object.fromEntries([...Object.entries(typed).map(([id, h]) => [id, Number(h) || 0]), ...[...paused].map((id) => [id, 0])]) as Record<string, number>;
    return share && total > 0
      ? shareHours(total, courses.map((c) => ({ id: c.goalId, hours: c.weeklyHours })), own)
      : Object.fromEntries(courses.map((c) => [c.goalId, paused.has(c.goalId) ? 0 : c.weeklyHours]));
  }, [share, total, courses, typed, paused]);
  const asked = Object.values(hours).reduce((sum, h) => sum + h, 0);
  const gap = asked - total;
  const valid = slots.length > 0 && slots.every(validSlot) && Object.entries(typed).every(([id, h]) => paused.has(id) || (Number(h) > 0 && Number(h) <= 80));
  const change = valid && share ? { slots, courses: planHours(courses, hours) } : null;
  const changeKey = change ? JSON.stringify(change) : "";

  // What the change would do, once typing stops.
  useEffect(() => {
    if (!change || !courses.length) return;
    let live = true;
    const timer = setTimeout(() => {
      api
        .previewStudyPlan(change)
        .then((r) => live && setAfter({ for: changeKey, courses: r.courses }))
        .catch(() => live && setAfter({ for: changeKey, courses: null }));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [changeKey]);

  const colors = useMemo(() => goalColors(goals, null), [goals]);
  const waiting = !!change && after?.for !== changeKey;
  const failed = !!change && !waiting && !after?.courses;
  const shown = new Map((change ? (waiting ? [] : (after?.courses ?? [])) : courses).map((c) => [c.goalId, c]));
  const pause = (id: string, on: boolean) => {
    setShare(true);
    setPaused((now) => new Set(on ? [...now, id] : [...now].filter((x) => x !== id)));
  };

  async function save() {
    if (!change) return;
    setBusy(true);
    setError(null);
    try {
      onSaved((await api.saveStudyPlan(change)).slots);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Study time and courses" onClose={onClose} busy={busy} keep={share}>
      <div className="study-plan">
        {!saved && !error && <p className="muted thinking" role="status">Reading your study times…</p>}
        {saved && (
          <>
            <section aria-label="Study times">
              <h3>When you study <span className="study-plan-total">{hoursLabel(total)} a week</span></h3>
              <StudyTimes
                slots={slots}
                onChange={(next) => {
                  setShare(true);
                  setSlots(next);
                }}
              />
            </section>
            {courses.length > 0 && (
              <section aria-label="Course load">
                <h3>
                  What you study <span className={`study-plan-total${gap > 0.01 ? " is-over" : ""}`}>{hoursLabel(asked)} of {hoursLabel(total)}</span>
                </h3>
                {gap > 0.01 && !share ? (
                  <p className="study-plan-gap">
                    Your courses ask for more than you have, so some wait.{" "}
                    <button type="button" className="link" onClick={() => setShare(true)}>Fit them to my study time</button>
                  </p>
                ) : gap < -0.24 && !share ? (
                  <p className="study-plan-gap">
                    {hoursLabel(-gap)} a week is free.{" "}
                    <button type="button" className="link" onClick={() => setShare(true)}>Use all my study time</button>
                  </p>
                ) : (
                  <p className="hint">Change one course and the others share the rest.</p>
                )}
                {failed && <p className="error-text" role="status">Couldn’t work out when each course would be done. You can still save.</p>}
                <ul className="study-plan-courses" role="list" aria-busy={waiting}>
                  {courses.map((c) => {
                    const off = paused.has(c.goalId);
                    const now = shown.get(c.goalId);
                    const shift = finishShift(c.finish, now?.finish ?? null);
                    return (
                      <li key={c.goalId} className={off ? "is-paused" : ""} style={{ "--goal-color": colors.get(c.slug) ?? "var(--muted)" } as CSSProperties}>
                        <span className="goal-dot" aria-hidden="true" />
                        <span className="study-plan-course">
                          <span className="study-plan-name">{c.statement}</span>
                          <span className="hint">
                            {off ? "Paused" : now?.finish ? `Done ${new Date(`${now.finish}T12:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : waiting ? "…" : failed ? "" : "No end date yet"}
                            {!off && shift && <strong> · {shift}</strong>}
                            {!off && now?.more && " · more to plan after"}
                            {!off && !!now?.late && <span className="error-text"> · {now.late} {now.late === 1 ? "class" : "classes"} too late for a due date</span>}
                          </span>
                        </span>
                        {!off && (
                          <label className="study-plan-hours">
                            <input
                              type="number"
                              min={0.25}
                              max={80}
                              step={0.25}
                              aria-label={`Hours a week for ${c.statement}`}
                              value={typed[c.goalId] ?? hours[c.goalId]}
                              onChange={(e) => {
                                setShare(true);
                                setTyped({ ...typed, [c.goalId]: e.target.value });
                              }}
                            />
                            <span className="hint">h</span>
                          </label>
                        )}
                        <button type="button" className="btn ghost small" aria-label={`${off ? "Resume" : "Pause"} ${c.statement}`} onClick={() => pause(c.goalId, !off)}>
                          {off ? "Resume" : "Pause"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" className="btn" disabled={busy || !change} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}
