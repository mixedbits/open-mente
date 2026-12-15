import type { AssessmentStart } from "../Assessment.tsx";
import type { GoalSummary } from "../api.ts";
import { EstimateNote } from "../FeatureUsage.tsx";
import type { useAssessments } from "./assessments.ts";
import { ConceptRow } from "./ConceptRow.tsx";
import type { RoadmapGroup } from "./facts.ts";
import type { RowTools } from "./rowTools.ts";

interface CheckpointProps {
  g: RoadmapGroup;
  summary: GoalSummary;
  assessments: ReturnType<typeof useAssessments>;
  onAssessment: (start: AssessmentStart) => void;
}

/** Where the milestone's checkpoint stands: passed, ready to take, or what it waits for. */
function CheckpointStatus({ g, summary, assessments, onAssessment }: CheckpointProps) {
  const { goal, milestones } = summary;
  const { assess, openOf } = assessments;
  if (g.id && milestones.find((m) => m.id === g.id)?.passedAt) return <span className="badge ok">Passed</span>;
  if (g.id && assess?.checkpointReady[g.id]) {
    return (
      <span className="row-end">
        {!openOf("checkpoint", g.id) && <EstimateNote estimate={assess?.estimates?.checkpoints[g.id]} />}
        <button type="button" className="btn ghost small" onClick={() => onAssessment(openOf("checkpoint", g.id!) ? { id: openOf("checkpoint", g.id!)!.id } : { kind: "checkpoint", milestoneId: g.id! })}>
          {openOf("checkpoint", g.id) ? "Continue checkpoint" : "Take checkpoint"}
        </button>
      </span>
    );
  }
  if (g.id && g.items.length > 0 && g.items.every((c) => c.optional)) return <span className="hint">Optional: beyond your target</span>;
  if (g.id && goal.mode === "strict") return <span className="hint">Opens when these are proficient</span>;
  return null;
}

interface Props extends CheckpointProps {
  /** The group's place among the roadmap's groups, from 0. */
  gi: number;
  /** Each concept's number on the roadmap. */
  order: Map<string, number>;
  rows: RowTools;
}

/** A milestone of the roadmap: its concepts' rows, then its checkpoint. */
export function MilestoneSection({ g, gi, order, rows, summary, assessments, onAssessment }: Props) {
  return (
    <section className="milestone">
      {g.title && (
        <div className="milestone-head">
          <span className="badge soft">Milestone {gi + 1}</span>
          <h2>{g.title}</h2>
        </div>
      )}
      <ol className="concepts">
        {g.items.map((c) => (
          <ConceptRow key={c.id} c={c} index={order.get(c.id)} rows={rows} />
        ))}
      </ol>
      {g.checkpoint && (
        <div className="checkpoint-row">
          <p className="checkpoint"><strong>Checkpoint:</strong> {g.checkpoint}</p>
          <CheckpointStatus g={g} summary={summary} assessments={assessments} onAssessment={onAssessment} />
        </div>
      )}
    </section>
  );
}
