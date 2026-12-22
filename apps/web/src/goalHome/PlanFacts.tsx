import { useState } from "react";
import type { AssessmentStart } from "../Assessment.tsx";
import * as api from "../api.ts";
import type { ConceptView, GoalEstimate, GoalSummary, QueueItem } from "../api.ts";
import { checkpointItem } from "../queueItems.ts";
import { formatTokens, formatUsd } from "../api.ts";
import { CostHint, noPriceNote, RoadmapCost } from "../CostEstimate.tsx";
import { EstimateNote } from "../FeatureUsage.tsx";
import { FitBanner, fitHeadline } from "../PlanBuilder.tsx";
import type { useAssessments } from "./assessments.ts";
import { costLine, fitFlag } from "./facts.ts";
import { MadeLine } from "../HowMade.tsx";

/** Sending an approved roadmap nothing was studied on back to a draft. */
export function useRebuild(goal: GoalSummary["goal"], onChanged: () => void) {
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildError, setRebuildError] = useState<string | null>(null);

  async function rebuild() {
    setRebuilding(true);
    setRebuildError(null);
    try {
      await api.reopenPlan(goal.slug);
      onChanged();
    } catch (e) {
      setRebuildError((e as Error).message);
      setRebuilding(false);
    }
  }
  return { rebuilding, rebuildError, rebuild };
}

type Assessments = ReturnType<typeof useAssessments>;

interface TimeFactProps {
  goal: GoalSummary["goal"];
  plan: api.PlanView;
  fitFlag: string | null;
  onChanged: () => void;
  onEditStudyTimes: () => void;
}

function TimeFact({ goal, plan, fitFlag, onChanged, onEditStudyTimes }: TimeFactProps) {
  // A course's date that doesn't fit is said too (SC3), when the goal's own deadline has nothing to say.
  const events = plan.plan.timeFit.events ?? [];
  const late = events.some((e) => e.fit === "infeasible");
  const flag = fitFlag ?? (late ? "A date doesn't fit" : events.some((e) => e.fit === "tight") ? "A date is tight" : null);
  return (
    <details className="fact" open={flag !== null}>
      <summary>
        <span className="fact-label">Time</span>
        <span className="fact-value">{fitHeadline(plan.plan.timeFit)}</span>
        {flag && <span className={`fact-flag ${plan.plan.timeFit.fit === "infeasible" || late ? "error" : "warn"}`}>{flag}</span>}
      </summary>
      {/* A course's dates (SC3), each with whether what it covers fits before it. */}
      {plan.plan.timeFit.events && plan.plan.timeFit.events.length > 0 && (
        <ul className="course-dates" role="list">
          {plan.plan.timeFit.events.map((e) => (
            <li key={`${e.at}:${e.title}`}>
              <strong>{new Date(`${e.at}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</strong> {e.title}
              <span className="hint">
                {e.kind === "exam" ? " · exam" : " · due"}
                {e.fit === "tight" ? " · tight" : e.fit === "infeasible" ? ` · doesn't fit: ${e.requiredWeeklyHours === null || !Number.isFinite(e.requiredWeeklyHours) ? "no time left" : `about ${e.requiredWeeklyHours} h a week`}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <FitBanner
        tf={plan.plan.timeFit}
        approved
        bare
        actions={{
          goal,
          onApply: async (patch) => {
            await api.updateGoal(goal.slug, patch);
            onChanged();
          },
          onEditStudyTimes,
        }}
      />
    </details>
  );
}

function CostFact({ estimate, costLine, concepts }: { estimate: GoalEstimate | null; costLine: string | null; concepts: ConceptView[] }) {
  const usage = estimate?.spent ?? null;
  return (
    <details className="fact">
      <summary>
        <span className="fact-label">Cost</span>
        <span className="fact-value">
        {costLine}
        {/* What "Study" on any row costs: in sight whatever is up next. */}
        {estimate && concepts.length > 0 && <>{costLine ? " · " : ""}<CostHint estimate={estimate.session} per="a lesson" /></>}
        {estimate && noPriceNote(estimate.session) && <span className="hint cost-no-price">{noPriceNote(estimate.session)}</span>}
      </span>
      </summary>
    {usage && usage.calls > 0 && (
      <p className="hint usage-inline">
        Model use for this goal so far: {formatTokens(usage.tokens)} tokens
        {usage.unpricedCalls < usage.calls && <> · {formatUsd(usage.costUsd)}{usage.unpricedCalls > 0 ? " + calls without a price" : ""}</>}
      </p>
    )}
    <RoadmapCost estimate={estimate} remaining />
    {estimate && concepts.length > 0 && (
      <p className="hint">
        <strong>Build lesson</strong> on any concept writes its lesson in the background, to start when you like: <CostHint estimate={estimate.session} per="a lesson" />.
      </p>
    )}
    </details>
  );
}

/** What the Starting point line says: the check to take, the one being made in the queue (PQ2), or the one waiting to be finished. */
function startingPointText(open: boolean, making: QueueItem | null): string {
  if (open) return "Your starting-point check is waiting to be finished.";
  if (making?.state === "failed") return "Your starting-point check couldn’t be made: open it to try again.";
  if (making) return "Your starting-point check is being made. The note at the bottom of the window says when it’s ready.";
  return "A 10-minute check: concepts you already know are placed out, and lessons start past them.";
}

function StartingPoint({ assess, openOf, onAssessment, making }: { assess: NonNullable<Assessments["assess"]>; openOf: Assessments["openOf"]; onAssessment: (start: AssessmentStart) => void; /** Its item in the queue, while it is made there (PQ2). */ making: QueueItem | null }) {
  const open = openOf("diagnostic");
  const startOrFollow = () => {
    if (open) onAssessment({ id: open.id });
    else onAssessment({ kind: "diagnostic", following: !!making });
  };
  let label = "Start the check";
  if (open) label = "Continue";
  else if (making) label = "Open";
  return (
    <div className="fact fact-row diagnostic">
      <span className="fact-label">Starting point</span>
      <span className={`fact-value${making && !open && making.state !== "failed" ? " thinking" : ""}`}>{startingPointText(!!open, making)}</span>
      <span className="fact-cta">
        {!open && !making && <EstimateNote estimate={assess?.estimates?.diagnostic} />}
        <button type="button" className="btn secondary small" onClick={startOrFollow}>{label}</button>
      </span>
    </div>
  );
}

interface RebuildFactProps {
  rebuilder: ReturnType<typeof useRebuild>;
  confirmRebuild: boolean;
  setConfirmRebuild: (confirm: boolean) => void;
}

function RebuildFact({ rebuilder, confirmRebuild, setConfirmRebuild }: RebuildFactProps) {
  const { rebuilding, rebuildError, rebuild } = rebuilder;
  return (
    <div className="fact rebuild">
      {confirmRebuild ? (
        <>
          <p>
            The roadmap goes back to a draft. You can ask for changes, build a new one, or approve it again. Lessons and practice already
            prepared for it are removed (what they cost stays on the Usage page).
          </p>
          <div className="actions">
            <button type="button" className="btn secondary small" disabled={rebuilding} onClick={() => void rebuild()}>
              {rebuilding ? "Reopening…" : "Rebuild roadmap"}
            </button>
            <button type="button" className="btn ghost small" disabled={rebuilding} onClick={() => setConfirmRebuild(false)}>Keep it</button>
          </div>
        </>
      ) : (
        <div className="head-row">
          <p className="muted">Not quite right? You haven't started yet, so you can still change this roadmap.</p>
          <button type="button" className="btn ghost small" onClick={() => setConfirmRebuild(true)}>Rebuild roadmap…</button>
        </div>
      )}
      {rebuildError && <p className="error-text" role="alert">{rebuildError}</p>}
    </div>
  );
}

interface Props extends RebuildFactProps {
  summary: GoalSummary;
  estimate: GoalEstimate | null;
  assessments: Assessments;
  /** Some required concept can still be tested by the starting-point check. */
  testable: boolean;
  onChanged: () => void;
  onEditStudyTimes: () => void;
  onAssessment: (start: AssessmentStart) => void;
  /** The queue's items: the starting-point check being made there says so on its line (PQ2). */
  queue: readonly QueueItem[];
}

export function PlanFacts({ summary, estimate, assessments, testable, rebuilder, confirmRebuild, setConfirmRebuild, onChanged, onEditStudyTimes, onAssessment, queue }: Props) {
  const { goal, concepts, plan } = summary;
  const { assess, openOf, diagnosticDone } = assessments;
  // The plan's facts in a line each (the detail opens under it).
  const tf = plan?.status === "approved" ? plan.plan.timeFit : null;
  const cost = costLine(estimate);
  return (
    <section className="panel plan-facts" aria-label="About this plan">
      {plan?.status === "approved" && <TimeFact goal={goal} plan={plan} fitFlag={fitFlag(tf)} onChanged={onChanged} onEditStudyTimes={onEditStudyTimes} />}
      {(cost || estimate) && <CostFact estimate={estimate} costLine={cost} concepts={concepts} />}
      {assess && !diagnosticDone && testable && <StartingPoint assess={assess} openOf={openOf} onAssessment={onAssessment} making={checkpointItem(queue, goal.slug, null)} />}
      {summary.canRebuild && <RebuildFact rebuilder={rebuilder} confirmRebuild={confirmRebuild} setConfirmRebuild={setConfirmRebuild} />}
      {plan?.status === "approved" && <MadeLine target={{ kind: "plan", id: plan.id, what: "roadmap" }} />}
    </section>
  );
}
