import type { ScoreWorking } from "../api.ts";
import { InlineText } from "../MathText.tsx";
import { answerLabel, lastMoveText, restText, shareText, shortDay } from "./scoreWorking.ts";

/** How the score is weighed, in plain words (D164). */
const HOW_IT_COUNTS = "Your score is the average of all your graded answers, old and new: a checked answer counts most, a multiple-choice one half, and an answer you revealed counts as a miss. Flashcards you rate yourself don't count once you have graded answers.";

/** Why a concept's score is what it is (GI1): the answers it is made of, with how much each counts, and the one that moved it last. */
export function ScoreWorkingPanel({ working }: { working: ScoreWorking }) {
  if (working.estimate === null || working.answers.length === 0) return null;
  const moved = lastMoveText(working);
  const rest = restText(working.rest);
  return (
    <details className="score-working">
      <summary>Why {Math.round(working.estimate * 100)}%?</summary>
      <p className="hint">{HOW_IT_COUNTS}</p>
      {moved && <p className="last-move">{moved}</p>}
      <ol className="working-list">
        {working.answers.map((a, i) => (
          <li key={i} className={a.ts === working.lastMove?.ts ? "moved" : undefined}>
            <span className="num">{shortDay(a.ts)}</span>
            <span className="what">
              {answerLabel(a)}
              {a.artifactRef?.startsWith("check:") && a.note && <span className="muted">: <InlineText text={a.note} /></span>}
            </span>
            <span className="num">{Math.round(a.score * 100)}%</span>
            <span className="num share">{shareText(a.share)}</span>
          </li>
        ))}
      </ol>
      {rest && <p className="hint">{rest}</p>}
    </details>
  );
}
