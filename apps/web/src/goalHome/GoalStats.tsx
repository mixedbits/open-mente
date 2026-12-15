import type { GoalSummary } from "../api.ts";
import { LEVELS_HINT } from "./conceptText.ts";
import type { GoalProgress } from "./facts.ts";

export function GoalStats({ summary, progress }: { summary: GoalSummary; progress: GoalProgress }) {
  const { dueCards, totalCards } = summary;
  const { pct, proficient, mastered, required, optionalCount, underway, lessonsDone } = progress;
  return (
    <div className="stats goal-stats">
      <div className="stat">
        <strong>{pct}%</strong>
        <span title={LEVELS_HINT}>
          {proficient} proficient · {mastered} mastered of {required.length} concepts{optionalCount ? ` (+${optionalCount} optional)` : ""}
          {/* Proficiency is the measure, but work on a concept shows before it gets there. */}
          {underway > 0 && ` · ${underway} under way`}
        </span>
        <div className="bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="stat">
        <strong>{lessonsDone}</strong>
        <span>{lessonsDone === 1 ? "lesson done" : "lessons done"}</span>
      </div>
      <div className="stat">
        <strong>{dueCards}</strong>
        <span>{dueCards === 1 ? "review due" : "reviews due"}</span>
      </div>
      <div className="stat">
        <strong>{totalCards}</strong>
        <span>review cards</span>
      </div>
    </div>
  );
}
