import { InlineText } from "../MathText.tsx";

/** How a lesson's check went on one of its objectives (GI3). */
export interface ObjectiveResult {
  text: string;
  /** Shown: its questions answered at 80% or more on average; not yet: under; unanswered: none of its questions answered yet. */
  state: "shown" | "not_yet" | "unanswered";
  /** Its own check questions answered, of how many. */
  answered: number;
  total: number;
}

/** The mark a check's answers on one objective are held to, as the check is held to it as a whole (D126). */
const SHOWN_AT = 0.8;

/** An objective's id is its place in the lesson's objectives (LQ1): "O1" for the first. */
const objectiveId = (index: number): string => `O${index + 1}`;

function stateOf(scores: readonly number[]): ObjectiveResult["state"] {
  if (!scores.length) return "unanswered";
  const average = scores.reduce((a, b) => a + b, 0) / scores.length;
  if (average >= SHOWN_AT) return "shown";
  return "not_yet";
}

/**
 * Which of a lesson's objectives its check showed, by the questions that name each one (LQ1). Extra questions asked
 * for while checking are practice and don't count. Empty for a lesson whose questions name no objective (written
 * before LQ1); an objective no question serves is left out.
 */
export function objectiveResults(
  objectives: readonly string[] | undefined,
  questions: readonly { objective?: string; extra?: boolean }[],
  checks: readonly { index: number; score: number }[],
): ObjectiveResult[] {
  const results: ObjectiveResult[] = [];
  (objectives ?? []).forEach((text, i) => {
    const own = questions.flatMap((q, index) => (q.objective === objectiveId(i) && !q.extra ? [index] : []));
    if (!own.length) return;
    const scores = checks.filter((c) => own.includes(c.index)).map((c) => c.score);
    results.push({ text, state: stateOf(scores), answered: scores.length, total: own.length });
  });
  return results;
}

const STATE_LABEL: Record<ObjectiveResult["state"], string> = { shown: "Shown", not_yet: "Not yet", unanswered: "Not answered yet" };
/** Each state's tag style: shown as a level is, not yet in the soft accent, unanswered muted. */
const STATE_BADGE: Record<ObjectiveResult["state"], string> = { shown: "ok", not_yet: "soft", unanswered: "muted" };

/** One line for the results: "You showed 2 of 3 objectives". */
export function objectivesHeadline(results: readonly ObjectiveResult[]): string {
  const shown = results.filter((r) => r.state === "shown").length;
  return `You showed ${shown} of ${results.length} objective${results.length === 1 ? "" : "s"}`;
}

/** Results by objective (GI3): each objective, whether the check showed it, and how many of its questions were answered. */
export function ObjectiveResults({ results, title }: { results: readonly ObjectiveResult[]; title?: string }) {
  if (!results.some((r) => r.state !== "unanswered")) return null;
  return (
    <div className="objective-results">
      <p className="hint">{title ?? objectivesHeadline(results)}</p>
      <ul>
        {results.map((r, i) => (
          <li key={i} className={r.state}>
            <span className={`badge ${STATE_BADGE[r.state]}`}>{STATE_LABEL[r.state]}</span>
            <span>
              <InlineText text={r.text} />
              {r.total > 1 && <span className="muted"> ({r.answered} of {r.total} questions answered)</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
