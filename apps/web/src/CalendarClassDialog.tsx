import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { CalendarClassDetails, ClassFitProposal } from "./api.ts";
import { CostHint } from "./CostEstimate.tsx";
import { formatDateShort } from "./calendarPage.ts";
import { InlineText } from "./MathText.tsx";
import { Modal } from "./Modal.tsx";

const lengths = [
  { value: "", label: "By its hours (auto)" },
  { value: "short", label: "Short" },
  { value: "standard", label: "Standard" },
  { value: "long", label: "Long" },
] as const;

function hoursText(h: number | null | undefined): string {
  if (h === null || h === undefined) return "—";
  return `${Math.round(h * 10) / 10} h`;
}

function minutesText(min: number): string {
  if (min >= 60) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  return `${min} min`;
}

/** A class opened on the calendar (CAL4): what it teaches, the hours it needs and the time it has; change them by hand or ask the tutor to fit the goals to the time. Nothing changes until agreed, and can be undone. */
export function CalendarClassDialog({
  conceptId,
  onClose,
  onChanged,
  onOpenGoal,
}: {
  conceptId: string;
  onClose: () => void;
  onChanged: () => void;
  onOpenGoal: (slug: string) => void;
}) {
  const [details, setDetails] = useState<CalendarClassDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const [criteria, setCriteria] = useState("");
  const [hours, setHours] = useState("");
  const [length, setLength] = useState<string>("");
  const [busy, setBusy] = useState<"saving" | "fitting" | "undoing" | null>(null);
  const [proposal, setProposal] = useState<(ClassFitProposal & { model: string }) | null>(null);
  const [makeSecond, setMakeSecond] = useState(true);

  useEffect(() => {
    let live = true;
    setError(null);
    api
      .getCalendarClass(conceptId)
      .then((r) => {
        if (!live) return;
        setDetails(r);
        setCriteria(r.class.masteryCriteria);
        setHours(r.class.estHours === null ? "" : String(r.class.estHours));
        setLength(r.class.lessonLength ?? "");
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [conceptId, version]);

  const reload = () => {
    setVersion((n) => n + 1);
    onChanged();
  };

  const save = async () => {
    if (!details) return;
    setBusy("saving");
    setError(null);
    setNotice([]);
    try {
      const hoursValue = hours.trim() === "" ? null : Number(hours);
      const r = await api.applyCalendarClass(conceptId, {
        masteryCriteria: criteria.trim(),
        estHours: hoursValue,
        lessonLength: (length || null) as "short" | "standard" | "long" | null,
      });
      setNotice(r.lines);
      setProposal(null);
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const fit = async () => {
    setBusy("fitting");
    setError(null);
    setNotice([]);
    try {
      const r = await api.fitCalendarClass(conceptId);
      setProposal({ ...r.proposal, model: r.model });
      setMakeSecond(!!r.proposal.secondClass);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const keepProposal = async () => {
    if (!proposal) return;
    setBusy("saving");
    setError(null);
    try {
      const r = await api.applyCalendarClass(conceptId, {
        masteryCriteria: proposal.masteryCriteria,
        estHours: proposal.estHours,
        lessonLength: (length || null) as "short" | "standard" | "long" | null,
        secondClass: makeSecond && proposal.secondClass ? proposal.secondClass : null,
      });
      setNotice(r.lines);
      setProposal(null);
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const undo = async () => {
    setBusy("undoing");
    setError(null);
    setNotice([]);
    try {
      const r = await api.undoCalendarClass(conceptId);
      setNotice([...r.lines, ...(r.keptAdded ? ["The added class has work, so it was kept."] : [])]);
      setProposal(null);
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const title = details ? `Class: ${details.class.title}` : "Class";
  const hoursValue = hours.trim() === "" ? null : Number(hours);
  const hoursValid = hours.trim() === "" || (Number.isFinite(hoursValue!) && hoursValue! > 0 && hoursValue! <= 80);
  const unchanged = details
    ? criteria.trim() === details.class.masteryCriteria && (hoursValid ? hoursValue : NaN) === details.class.estHours && (length || null) === details.class.lessonLength
    : true;
  const time = details?.time ?? null;
  const earliest = time?.neededFor.length ? time.neededFor[0]! : null;
  const timeHours = time && time.availableMinutes > 0 ? Math.round((time.availableMinutes / 60) * 10) / 10 : null;

  return (
    <Modal title={title} onClose={onClose} busy={busy !== null} keep>
      <div className="calendar-class">
        {error && <p className="error-text" role="alert">{error}</p>}
        {!details && !error && <p className="muted thinking">Loading the class…</p>}
        {details && (
          <>
            <div className="calendar-class-facts">
              <div>
                <span className="label">What it teaches</span>
                <p><InlineText text={details.class.masteryCriteria} /></p>
              </div>
              <div className="calendar-class-numbers">
                <div>
                  <span className="label">Hours it needs</span>
                  <p>{hoursText(details.class.estHours)}</p>
                </div>
                <div>
                  <span className="label">Time it has</span>
                  <p>
                    {time ? minutesText(time.availableMinutes) : "Planned dates aren’t available yet"}
                    {earliest && <span className="hint"> (stopping at {earliest.title}, {formatDateShort(earliest.date)})</span>}
                  </p>
                </div>
              </div>
              {time && time.days.length > 0 && (
                <p className="hint">
                  On its days: {time.days.map((d) => `${formatDateShort(d.date)}${d.start ? ` ${d.start}` : ""} (${d.minutes} min)`).join(", ")}
                </p>
              )}
            </div>
            {details.class.given && <p className="calendar-class-warning">{details.class.given}</p>}
            {details.class.started || details.class.hasWork ? (
              <p className="hint">
                {details.class.started ? "A lesson already started keeps its text." : "Work already done stays as evidence."} Graded work counts as it did; easier goals never make a lesson proficient by themselves. Its lesson says its goals changed since.
              </p>
            ) : null}
            {details.prepared.oldLessons > 0 && (
              <p className="calendar-class-notice">
                {details.prepared.oldLessons === 1 ? "1 lesson" : `${details.prepared.oldLessons} lessons`} made for the old goals and not started will be made again.{" "}
                {details.prepared.remakeEstimate && <CostHint estimate={details.prepared.remakeEstimate} per="a lesson" />}
              </p>
            )}
            {notice.length > 0 && (
              <ul className="calendar-class-lines" role="status">
                {notice.map((line, i) => (
                  <li key={i}><InlineText text={line} /></li>
                ))}
              </ul>
            )}

            <div className="calendar-class-form">
              <label className="field">
                <span>What mastering it means</span>
                <textarea rows={3} maxLength={500} value={criteria} onChange={(e) => setCriteria(e.target.value)} />
              </label>
              <div className="calendar-class-row">
                <label className="field">
                  <span>Hours it needs</span>
                  <input type="number" min={0.1} max={80} step={0.1} placeholder="Not set" value={hours} onChange={(e) => setHours(e.target.value)} />
                </label>
                <label className="field">
                  <span>Lesson length</span>
                  <select value={length} onChange={(e) => setLength(e.target.value)}>
                    {lengths.map((l) => (
                      <option key={l.value} value={l.value}>{l.label}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="actions">
                <button type="button" className="btn" disabled={!hoursValid || unchanged || busy !== null} onClick={() => void save()}>
                  {busy === "saving" ? "Saving…" : "Save changes"}
                </button>
                <button type="button" className="btn secondary" disabled={!details.fit || busy !== null} onClick={() => void fit()} title={details.fit ? undefined : "Connect a model to fit goals automatically"}>
                  {busy === "fitting" ? "Fitting…" : "Fit to this time"}
                </button>
                {details.fit?.estimate && <CostHint estimate={details.fit.estimate} />}
              </div>
              {!details.fit && <p className="hint">Connect a model to have the goals fitted to the time automatically.</p>}
            </div>

            {proposal && (
              <div className="calendar-class-proposal" aria-live="polite">
                <h3>Fit to {timeHours !== null ? hoursText(timeHours) : "the time it has"}</h3>
                <div className="calendar-class-before-after">
                  <div>
                    <span className="label">Before</span>
                    <p><InlineText text={details.class.masteryCriteria} /></p>
                    <p className="hint">{hoursText(details.class.estHours)}</p>
                  </div>
                  <div>
                    <span className="label">After</span>
                    <p><InlineText text={proposal.masteryCriteria} /></p>
                    <p className="hint">{hoursText(proposal.estHours)}</p>
                  </div>
                </div>
                {proposal.leftOut && <p className="hint"><strong>Left out:</strong> <InlineText text={proposal.leftOut} /></p>}
                {proposal.secondClass && (
                  <label className="calendar-class-check">
                    <input type="checkbox" checked={makeSecond} onChange={(e) => setMakeSecond(e.target.checked)} />
                    <span>
                      Make what is left out a second class after this one: <strong><InlineText text={proposal.secondClass.title} /></strong> ({hoursText(proposal.secondClass.estHours)}): <InlineText text={proposal.secondClass.masteryCriteria} />
                    </span>
                  </label>
                )}
                <div className="actions">
                  <button type="button" className="btn" disabled={busy !== null} onClick={() => void keepProposal()}>
                    {busy === "saving" ? "Saving…" : "Keep these goals"}
                  </button>
                  <button type="button" className="btn secondary" disabled={busy !== null} onClick={() => setProposal(null)}>Cancel</button>
                </div>
              </div>
            )}

            {details.undo && (
              <div className="calendar-class-undo">
                <button type="button" className="btn ghost small" disabled={busy !== null} onClick={() => void undo()}>
                  {busy === "undoing" ? "Undoing…" : "Undo last change"}
                </button>
                <span className="hint">Back to: <InlineText text={details.undo.previousMasteryCriteria} /> ({hoursText(details.undo.previousEstHours)})</span>
              </div>
            )}
            <div className="actions">
              <button type="button" className="btn secondary" onClick={() => onOpenGoal(details.class.goalSlug)}>Open goal</button>
              <button type="button" className="btn ghost" onClick={onClose}>Close</button>
            </div>
          </>
        )}
        {!details && error && (
          <div className="actions">
            <button type="button" className="btn secondary" onClick={onClose}>Close</button>
          </div>
        )}
      </div>
    </Modal>
  );
}
