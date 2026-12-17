import type { SetUpState, StandingState } from "./api.ts";
import { EstimateNote } from "./FeatureUsage.tsx";
import { stepText } from "./standingRows.ts";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Setting up the subjects that aren't (SN7): how it goes while it does, what is left to do, or that it is done. `ran`: it was seen running on this page. */
export function SetUpPanel({ state, ran, onSetUpAll }: { state: StandingState; ran: boolean; onSetUpAll: () => void }) {
  const { prepare, toSetUp, pending, estimates } = state;
  if (prepare.running) return <Progress prepare={prepare} />;
  const left = toSetUp.length > 0 || pending.untagged > 0;
  if (!left) return ran && !prepare.error ? <p className="panel set-up-done" role="status">✓ Your subjects are set up.</p> : null;
  return (
    <div className="panel set-up">
      <div>
        <h2>{whatIsLeft(toSetUp.length, pending.untagged)}</h2>
        <p className="muted">
          Setting up a subject writes the topics of its levels and counts your concepts on them, so your level can be worked out. Do it for one below, or for all.
        </p>
        {prepare.error && <p className="error-text" role="alert">The last try stopped: {prepare.error}</p>}
      </div>
      <div className="cta">
        <button type="button" className="btn" onClick={onSetUpAll}>Set up all</button>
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

/** Which subject, what is being done to it, and how far the whole is. */
function Progress({ prepare }: { prepare: SetUpState }) {
  const { now, done, total } = prepare;
  const at = Math.min(done + 1, total);
  return (
    <div className="panel set-up-running" role="status">
      <h2>{total > 1 ? `Setting up your subjects: ${at} of ${total}` : "Setting up your subject"}</h2>
      <div className="bar" role="progressbar" aria-label="Subjects set up" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <span style={{ width: `${Math.max(4, Math.round((done / Math.max(1, total)) * 100))}%` }} />
      </div>
      <p className="thinking">{now ? `${now.name}: ${stepText(now).toLowerCase()}` : "Starting"}</p>
      <p className="hint">You can leave this page: it carries on.</p>
    </div>
  );
}
