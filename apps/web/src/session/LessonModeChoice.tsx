import { useEffect, useState } from "react";
import * as api from "../api.ts";
import type { LessonMode, SessionView } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";

const LABEL = { guided: "Guided by the reading", written: "Written for me" } as const;

/** How the lesson is taught, and teaching it the other way. */
function useLessonMode({ session, onChanged, onBusy }: Switching) {
  const [mode, setMode] = useState<LessonMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guided = !!session.lesson?.guided;
  useEffect(() => {
    let live = true;
    api
      .getLessonMode(session.id)
      .then((m) => live && setMode(m))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [session.id, guided]);
  async function pick(to: "guided" | "written") {
    setBusy(true);
    onBusy?.(true);
    setError(null);
    try {
      onChanged((await api.setLessonMode(session.id, to)).session);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }
  return { mode, busy, error, pick };
}

interface Switching {
  session: SessionView;
  onChanged: (next: SessionView) => void;
  onBusy?: (busy: boolean) => void;
}

/**
 * In a lesson under way (GU4), until its check is begun: **Write me a lesson** beside the reading, and **Back to the
 * reading** on the lesson written, which is kept, so going between them costs nothing.
 */
export function LessonOtherWay(props: Switching) {
  const { mode, busy, error, pick } = useLessonMode(props);
  const guided = !!props.session.lesson?.guided;
  // (The mode read may still be of the lesson as it was, just after a switch.)
  if (!mode?.canSwitch || (mode.mode === "guided") !== guided) return null;
  const { other } = mode;
  // A lesson that was written from the start is changed before it is begun, or built again.
  if (!guided && !other.kept) return null;
  const label = !guided ? "← Back to the reading" : other.kept ? "The lesson written for me" : "Write me a lesson";
  return (
    <div className="lesson-other-way">
      <button type="button" className="btn ghost small" disabled={busy} onClick={() => void pick(other.mode)}>{busy && !other.kept ? "Writing your lesson…" : label}</button>
      {!busy && !other.kept && <ActionCost estimate={other.estimate} per="to have it written for you" />}
      {busy && !other.kept && <span className="hint" role="status">Keep reading: it opens here once it's written.</span>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Guided by the reading · Written for me (GU2, D169), before a lesson is started: the course's own readings as the
 * lesson, with the tutor beside them, or a lesson written for the learner. Switching keeps the other, so switching
 * back costs nothing; the way chosen is the concept's from now.
 */
export function LessonModeChoice(props: Switching) {
  const { mode, busy, error, pick } = useLessonMode(props);
  if (!mode?.guidable || !mode.canSwitch) return null;
  const other = mode.other;
  return (
    <div className="lesson-mode">
      <div className="segmented" role="tablist" aria-label="How this lesson is taught">
        {(["guided", "written"] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode.mode === m} className={mode.mode === m ? "active" : ""} disabled={busy} onClick={() => mode.mode !== m && void pick(m)}>
            {LABEL[m]}
          </button>
        ))}
      </div>
      <p className="hint">
        {busy
          ? other.mode === "guided"
            ? "Setting up the lesson around its reading…"
            : "Writing the lesson for you…"
          : mode.mode === "guided"
            ? "You read the course's own pages, with your tutor beside them, then check what you learned."
            : "A lesson written for you, from the course's readings."}
        {!busy && (other.kept ? ` The other way is kept: switching back is free.` : null)}
      </p>
      {!busy && !other.kept && <ActionCost estimate={other.estimate} per={`to have it ${other.mode === "guided" ? "guided by the reading" : "written for you"}`} />}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}
