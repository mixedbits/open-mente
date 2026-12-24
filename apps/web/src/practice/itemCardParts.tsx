import type { PracticeItem } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { MathText } from "../MathText.tsx";
import { AskOnPhone } from "../PhoneLink.tsx";
import { ProblemTools } from "../ProblemTools.tsx";
import { MODEL_GRADED } from "./itemTypes.ts";
import type { ItemCardState, LastResult } from "./useItemCard.ts";

/** The card's colour once it is answered (not in an exam, which says nothing until it is finished). */
export function resultClass({ item, last }: ItemCardState): string {
  if (!last || item.exam) return "";
  if (last.correct) return "is-correct";
  return "is-wrong";
}

/** Kinds of problem answered as text on the phone (as the gateway's phone questions have them): with choices and orderings, what it can take. */
const PHONE_TEXT = new Set(["numeric", "expression", "short", "essay", "analysis", "task", "revise"]);

/**
 * Whether On my phone is offered for this problem (PH12): it can be answered there, and isn't answered for good here
 * (a multiple-choice problem is answered once; an exam's question once on the phone).
 */
function onThePhone({ item, worked, attempted }: ItemCardState): boolean {
  const kind = item.type === "choice" || item.type === "chronology" || PHONE_TEXT.has(item.type) || worked;
  if (!kind) return false;
  if (item.type === "choice" && item.solution) return false;
  return !(item.exam && attempted);
}

/** The problem's number, its difficulty, and its tools. */
export function cardHead(card: ItemCardState) {
  const { item, n, onAsk, worked, withWorking, response, working } = card;
  return (
    <div className="head-row">
      <span className="badge muted">Problem {n}</span>
      <span className="row-end">
        <span className="hint">{"●".repeat(item.difficulty)}{"○".repeat(3 - item.difficulty)}</span>
        {onThePhone(card) && <AskOnPhone k={`item:${item.id}`} />}
        {/* Not in an exam, which is closed-book: nothing is copied out or put to a tutor there. */}
        {/* The tutor is shown the working too, when there is some. */}
        {!item.exam && <ProblemTools parts={item} onAsk={onAsk && ((text) => {
          const work = (worked ? response : withWorking ? working : "").trim();
          onAsk(work ? `${text}\n\nMy working so far:\n${work}` : text);
        })} />}
      </span>
    </div>
  );
}

/** Nothing has been written to submit yet (or, for a passage to revise, nothing was changed). */
function nothingToSubmit({ item, coefs, artistGuess, yearGuess, response, unchanged }: ItemCardState): boolean {
  if (item.type === "equation") return coefs.filter(Boolean).length !== (item.reactants?.length ?? 0) + (item.products?.length ?? 0);
  if (item.type === "chronology") return false;
  if (item.type === "identify") return !artistGuess.trim() && !yearGuess.trim();
  return !response.trim() || unchanged;
}

function submitLabel({ item, busy, worked, attempted, locked }: ItemCardState): string {
  if (busy) {
    if (item.exam) return "Saving…";
    if (worked) return "Reading your answer…";
    return "Checking…";
  }
  if (item.exam) {
    if (locked) return "Answer recorded";
    if (attempted) return "Change answer";
    return "Submit answer";
  }
  if (attempted) return "Submit again";
  return "Submit";
}

/** Submit, and beside it what grading costs, a hint, and the solution. */
export function cardActions(card: ItemCardState) {
  const { item, costs, worked, busy, locked, sameAsGiven, hints, setHints, choiceDone, check, reveal } = card;
  return (
    <div className="actions">
      {!choiceDone && <button
        type="button"
        className="btn"
        disabled={busy || locked || sameAsGiven || nothingToSubmit(card)}
        onClick={() => void check()}
      >
        {submitLabel(card)}
      </button>}
      {item.type === "choice" && !item.exam && <span className="hint">Checked against the answer key. It counts half as much as a worked answer.</span>}
      {(MODEL_GRADED.has(item.type) || worked) && !locked && (
        <>
          {worked && <span className="hint">Graded on your steps and on reaching the right answer.</span>}
          <ActionCost estimate={costs?.grade} />
        </>
      )}
      {!item.exam && item.hints.length > hints && !item.solution && (
        <button type="button" className="btn ghost small" onClick={() => setHints(hints + 1)}>Hint</button>
      )}
      {!item.exam && !item.solution && (
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => void reveal()} title="Counts as not knowing it yet">
          Show solution
        </button>
      )}
    </div>
  );
}

/** How the grade is coloured: replaced by a second opinion, or good, middling or wrong. */
function fitClass({ appealed }: ItemCardState, last: LastResult): string {
  if (appealed) return "replaced";
  if (last.grader === "llm") {
    if (last.score >= 0.8) return "ok";
    if (last.score >= 0.5) return "warn";
    return "error";
  }
  if (last.correct) return "ok";
  return "error";
}

/** The grade and what was said about the answer: a score from a model, right or wrong from code. */
function grade({ item, appealed }: ItemCardState, last: LastResult) {
  if (last.grader === "llm") {
    return (
      <>
        <strong>{Math.round((appealed ? appealed.originalScore : last.score) * 100)}%</strong>
        <MathText text={last.feedback} />
      </>
    );
  }
  if (item.type === "choice" || item.type === "figure") {
    return (
      <>
        <strong>{last.correct ? "✓ Right" : "✗ Not right"}</strong>
        <MathText text={last.feedback} />
      </>
    );
  }
  return <strong>{last.correct ? "✓ " : "✗ "}{last.feedback}</strong>;
}

/** How the latest answer did. */
export function feedback(card: ItemCardState, last: LastResult) {
  const { appealed, result, worked } = card;
  return (
    <div className={`fit ${fitClass(card, last)}`} aria-live="polite">
      {appealed ? <span className="hint">First grade, replaced by the second opinion below:</span> : null}
      {grade(card, last)}
      {result?.failures && result.failures.length > 0 && (
        <ul className="failures">
          {result.failures.map((f) => (
            <li key={f.test}><code>{f.test}</code> — {f.error}</li>
          ))}
        </ul>
      )}
      {result?.grader === "llm" && !worked && <span>Graded by your grader model against a rubric.</span>}
      {result && !result.counted && <span>Practice only: your first attempt is the one that counts toward mastery.</span>}
    </div>
  );
}

function solutionTitle(item: PracticeItem): string {
  if (item.type === "short" || item.type === "essay" || item.type === "analysis") return "Model answer";
  if (item.type === "revise") return "A strong revision";
  if (item.type === "chronology") return "Why this order";
  if (item.type === "identify") return "How to tell";
  return "Worked solution";
}

/** The solution, once it is shown: open when the answer just given was wrong. */
export function solution({ item, result }: ItemCardState) {
  return (
    <details className="solution" open={!!result && !result.correct}>
      <summary>
        {solutionTitle(item)}
        {item.answer ? <> · answer <code>{item.answer}</code></> : null}
        {item.coefficients ? <> · balanced <code>{item.coefficients.join(", ")}</code></> : null}
      </summary>
      {item.timeline && (
        <ol className="timeline">{item.timeline.map((t) => <li key={t.text}><strong>{t.year}</strong> {t.text}</li>)}</ol>
      )}
      <MathText text={item.solution!} movable />
      {item.rubric && (
        <>
          <p className="hint">A full answer covers:</p>
          <ul className="rubric">{item.rubric.map((r) => <li key={r}>{r}</li>)}</ul>
        </>
      )}
    </details>
  );
}
