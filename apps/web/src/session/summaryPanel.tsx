import * as api from "../api.ts";
import type { SessionSummary } from "../api.ts";
import { standing } from "../GoalHome.tsx";
import { mixUp } from "./steps.ts";
import { SLIP_ADVICE } from "../goalHome/mistakes.ts";
import { ObjectiveResults, objectiveResults } from "./objectiveResults.tsx";

// The lesson's steps (this file and the others named for a step or a panel of the page's middle) are plain
// functions that return what to show, called by the page; they are not components. They take turns in one place
// on the page, and what two of them have in common there is kept as the page goes from one to the other.

/** What this lesson did for the concept, and so what comes next. */
function whatComesNext(concept: string, now: NonNullable<SessionSummary["standing"]>) {
  if (now.mastered) return <>You've mastered <strong>{concept}</strong>: your roadmap moves on from it.</>;
  if (now.proficient) return <>You're proficient in <strong>{concept}</strong>: you've shown you can do it, and your roadmap moves on from it. Practise it, and it is mastered once it holds up on a later day.</>;
  if (now.estimate !== null) return <>Your work on <strong>{concept}</strong> is now at {standing(now.estimate, false)}: that is your recent graded answers on it, the latest counting most. There is more to do on it: another lesson, a new one, goes back over what was shaky.</>;
  return null;
}

/** The lesson is finished: what was done in it, and where the concept stands. */
export function summaryPanel({ summary, usage, refresh, session, onExit }: {
  summary: SessionSummary;
  usage: api.UsageTotals | null;
  /** The lesson was a refresher. */
  refresh: boolean | undefined;
  /** The lesson and its check answers, for the results by objective (GI3). */
  session: Pick<api.SessionView, "lesson" | "progress"> | null;
  onExit: () => void;
}) {
  const byObjective = session?.lesson ? objectiveResults(session.lesson.objectives, session.lesson.checkQuestions, session.progress.checks) : [];
  return (
    <div className="panel">
      <h2>Nice work.</h2>
      <ul className="rubric">
        {summary.practice.answered > 0 && <li>Practice: {summary.practice.correct} of {summary.practice.answered} right on the first try</li>}
        {summary.review && summary.review.answered > 0 && <li>From earlier ({summary.review.concept}): {summary.review.correct} of {summary.review.answered} right</li>}
        {summary.check !== null && <li>Your answers to the check: {summary.check}%</li>}
        {summary.reviews > 0 && <li>{summary.reviews} flashcards reviewed</li>}
        {summary.cardsAdded > 0 && <li>{summary.cardsAdded} new flashcards for future warm-ups</li>}
        {summary.newMisconceptions.map((m) => <li key={m}>To work on next time: {mixUp(m)}</li>)}
        {/* Slips in the steps, apart from trouble with the idea (GI4). */}
        {(summary.slips?.length ?? 0) > 0 && <li title={SLIP_ADVICE}>Slips in the steps: {summary.slips!.join("; ")}</li>}
      </ul>
      {/* Which objectives the check showed, and which not yet (GI3). */}
      <ObjectiveResults results={byObjective} />
      {/* What this lesson did for the concept, and so what comes next. */}
      {/* A refresher is on something already proficient or mastered: there is no "what comes next" to say about it. */}
      {summary.standing && summary.concept && !refresh && (
        <p>
          {whatComesNext(summary.concept, summary.standing)}
        </p>
      )}
      <p className="muted">Your next lesson is being prepared around what happened today.</p>
      {usage && usage.calls > 0 && (
        <p className="hint">
          Model use for this lesson: {api.formatTokens(usage.tokens)} tokens
          {usage.unpricedCalls < usage.calls && <> · {api.formatUsd(usage.costUsd)}</>}
        </p>
      )}
      <div className="actions"><button type="button" className="btn" onClick={onExit}>Back to goal</button></div>
    </div>
  );
}
