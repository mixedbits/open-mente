import type { GoalSummary } from "../api.ts";
import { levelLabel } from "../RaiseTarget.tsx";

/** Additions proposed for a higher target, waiting for review. */
export function ExtensionPanel({ goal, extension, onEdit }: { goal: GoalSummary["goal"]; extension: NonNullable<GoalSummary["extension"]>; onEdit: () => void }) {
  return (
    <div className="panel next">
      <div>
        <h2>{goal.space ? "Additions for going deeper are ready" : "Additions for a higher target are ready"}</h2>
        <p className="muted">
          {extension.extension.concepts.length} new concepts (about {extension.addedHours} hours) to reach {levelLabel(goal, extension.targetLevel)}. Nothing changes until you
          approve them.
        </p>
      </div>
      <button type="button" className="btn secondary" onClick={onEdit}>Review</button>
    </div>
  );
}

/** A strict goal's nudge when study times were missed. */
export function MissedNudge({ missed, onEdit, onEditStudyTimes }: { missed: NonNullable<GoalSummary["missed"]>; onEdit: () => void; onEditStudyTimes: () => void }) {
  return (
    <div className="alert muted-alert missed" role="status">
      You've missed {missed.missed} of your last {missed.scheduled} study times. Want to adjust the plan so it fits your weeks?{" "}
      <button type="button" className="link" onClick={onEditStudyTimes}>Change study times</button>
      {" · "}
      <button type="button" className="link" onClick={onEdit}>Change hours or deadline</button>
    </div>
  );
}
