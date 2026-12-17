import { useEffect, useRef, type RefObject } from "react";
import type { SetUpState, StandingState } from "./api.ts";
import { EstimateNote } from "./FeatureUsage.tsx";
import { stepText } from "./standingRows.ts";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Setting up the subjects that aren't (SN7): how it goes while it does, what is left to do, or that it is done. `ran`: it was seen running on this page. */
export function SetUpPanel(props: { state: StandingState; ran: boolean; onSetUpAll: () => void }) {
  return (
    <>
      {/* Always there, and short: a screen reader reads each change, not the panel. */}
      <p className="visually-hidden" role="status">{announcement(props.state, props.ran)}</p>
      <Panel {...props} />
    </>
  );
}

const DONE = "Your subjects are set up.";
const isLeft = ({ toSetUp, pending }: StandingState) => toSetUp.length > 0 || pending.untagged > 0;

function announcement(state: StandingState, ran: boolean): string {
  const { prepare } = state;
  if (prepare.running) return `${heading(prepare)}. ${nowText(prepare)}`;
  return ran && !isLeft(state) ? DONE : "";
}

function Panel({ state, ran, onSetUpAll }: { state: StandingState; ran: boolean; onSetUpAll: () => void }) {
  const { prepare, toSetUp, pending, estimates } = state;
  const pressed = useRef(false);
  const progress = useRef<HTMLHeadingElement>(null);
  // The button pressed goes away: the keyboard goes to what takes its place.
  useEffect(() => {
    if (prepare.running && pressed.current) progress.current?.focus();
    pressed.current = false;
  }, [prepare.running]);
  function setUpAll() {
    pressed.current = true;
    onSetUpAll();
  }
  if (prepare.running) return <Progress prepare={prepare} headingRef={progress} />;
  if (!isLeft(state)) return ran ? <p className="panel set-up-done">✓ {DONE}</p> : null;
  return (
    <div className="panel set-up">
      <div>
        <h2>{whatIsLeft(toSetUp.length, pending.untagged)}</h2>
        <p className="muted">
          Setting up a subject writes the topics of its levels and counts your concepts on them, so your level can be worked out.{toSetUp.length > 0 && " Do it for one below, or for all."}
        </p>
        {prepare.error && <p className="error-text" role="alert">The last try stopped: {prepare.error}</p>}
      </div>
      <div className="cta">
        <button type="button" className="btn" onClick={setUpAll}>Set up all</button>
        <EstimateNote estimate={estimates?.setUpAll} />
      </div>
    </div>
  );
}

function whatIsLeft(subjects: number, unplaced: number): string {
  if (subjects === 0) return `${count(unplaced, "concept")} not in a subject yet`;
  const left = `${count(subjects, "subject")} to set up`;
  return unplaced > 0 ? `${left}, and ${count(unplaced, "concept")} not in one yet` : left;
}

function heading({ done, total }: SetUpState): string {
  return total > 1 ? `Setting up your subjects: ${Math.min(done + 1, total)} of ${total}` : "Setting up your subject";
}

function nowText({ now }: SetUpState): string {
  return now ? `${now.name}: ${stepText(now).toLowerCase()}` : "Waiting to start";
}

/** Which subject, what is being done to it, and how far the whole is. */
function Progress({ prepare, headingRef }: { prepare: SetUpState; headingRef: RefObject<HTMLHeadingElement | null> }) {
  const { done, total } = prepare;
  return (
    <div className="panel set-up-running">
      <h2 ref={headingRef} tabIndex={-1}>{heading(prepare)}</h2>
      <div className="bar" role="progressbar" aria-label="Subjects set up" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <span style={{ width: `${Math.max(4, Math.round((done / Math.max(1, total)) * 100))}%` }} />
      </div>
      <p className="thinking">{nowText(prepare)}</p>
      <p className="hint">You can leave this page: it carries on.</p>
    </div>
  );
}
