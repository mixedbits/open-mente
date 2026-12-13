import { ActionCost, useActionEstimates } from "./CostEstimate.tsx";

/**
 * The background job (D59): preparing a session happens while the learner keeps using the app. One at a time,
 * shown in a toast that follows them, with Cancel. (A roadmap is built through the queue, QP1.)
 */
export interface Job {
  kind: "session";
  /** The goal it's for. */
  slug: string;
  /** What it's for, in words (the goal, or the concept being studied). */
  what: string;
  state: "running" | "ready" | "failed";
  /** The current stage ("Writing your lesson…"). */
  stage: string;
  /** Why it failed. */
  message: string | null;
  /** Something else was asked for while this was running: the toast says "one at a time" until it ends. */
  nudge: boolean;
}

function jobTitle(job: Job): string {
  if (job.state === "running") return "Preparing your lesson";
  if (job.state === "ready") return "Your lesson is ready";
  return "Couldn't prepare your lesson";
}

/** The toast: what's happening, Cancel while it runs; then the way in, or the error and a retry. */
export function JobToast({ job, onOpen, onCancel, onRetry, onDismiss }: { job: Job; onOpen: () => void; onCancel: () => void; onRetry: () => void; onDismiss: () => void }) {
  // Trying again makes the model calls again (D56): say what that costs.
  const costs = useActionEstimates();
  return (
    <div className={`toast ${job.state}`} role="status">
      <div className="toast-text">
        <strong>{jobTitle(job)}</strong>
        <span className="muted toast-what" title={job.what}>{job.what}</span>
        {job.state === "running" && <span className="muted thinking" aria-hidden="true">{job.stage}</span>}
        {job.state === "running" && job.nudge && <span className="hint">One at a time: this finishes first, or cancel it.</span>}
        {job.state === "failed" && <span className="error-text">{job.message ?? "Something went wrong."}</span>}
      </div>
      <div className="toast-actions">
        {job.state === "running" && <button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button>}
        {job.state === "ready" && <button type="button" className="btn small" onClick={onOpen}>Start</button>}
        {job.state === "failed" && <button type="button" className="btn secondary small" onClick={onRetry}>Try again</button>}
        {job.state === "failed" && <ActionCost estimate={costs?.session} />}
        {job.state !== "running" && <button type="button" className="btn ghost small" onClick={onDismiss}>Dismiss</button>}
      </div>
    </div>
  );
}
