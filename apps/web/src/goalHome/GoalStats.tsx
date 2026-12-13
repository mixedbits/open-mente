import type { GoalSummary } from "../api.ts";
import type { GoalProgress } from "./facts.ts";

export function GoalStats({ summary, progress }: { summary: GoalSummary; progress: GoalProgress }) {
  const { dueCards, totalCards } = summary;
  const { pct, mastered, required, optionalCount, underway, lessonsDone } = progress;
  return (
    <div className="stats goal-stats">
      <div className="stat">
        <strong>{pct}%</strong>
        <span>
          {mastered} of {required.length} concepts mastered{optionalCount ? ` (+${optionalCount} optional)` : ""}
          {/* Mastery is the measure, but work on a concept shows before it gets there. */}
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
