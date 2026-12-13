import type { CheckResult, Estimate } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { MathText } from "../MathText.tsx";

/** How an option is marked once the question is graded: the key is right, and the graded answer wrong if it isn't the key. */
function optionMark(i: number, result: CheckResult | null, right: number | undefined): string {
  if (!result || right === undefined) return "";
  if (i === right) return "right";
  if (String(i) === result.answer) return "wrong";
  return "";
}

/** A multiple-choice question's options: pick one. */
export function CheckOptions({ name, options, answer, result, right, onPick }: { /** The radio group's name. */ name: string; options: string[]; /** The option picked, as its index in text. */ answer: string; result: CheckResult | null; /** The key, once it is known. */ right: number | undefined; onPick: (answer: string) => void }) {
  return (
    <div className="options" role="radiogroup" aria-label="Choose one">
      {options.map((o, i) => {
        // Right and wrong are marked for the answer that was graded, not for a pick made since.
        const state = optionMark(i, result, right);
        return (
          <label key={i} className={`option ${String(i) === answer ? "selected" : ""} ${state}`}>
            <input type="radio" name={name} checked={String(i) === answer} disabled={!!result} onChange={() => onPick(String(i))} />
            <span className="dot" aria-hidden="true" />
            <span className="option-label"><MathText text={o} /></span>
          </label>
        );
      })}
    </div>
  );
}

/** What the Submit button says. */
export function submitLabel(busy: boolean, choice: boolean, answered: boolean): string {
  if (busy && choice) return "Checking…";
  if (busy) return "Reading your answer…";
  if (answered) return "Submit again";
  return "Submit";
}

/** How the answer is graded, said beside the Submit button. */
export function gradingHint(choice: boolean, problem: boolean): string {
  if (choice) return "Checked against the answer key. It counts half as much as a worked answer.";
  if (problem) return "Graded on your steps and on reaching the right answer.";
  return "Graded by your grader model against a rubric.";
}

function scoreTone(score: number): string {
  if (score >= 0.8) return "ok";
  if (score >= 0.5) return "warn";
  return "error";
}

/** The grade as shown: right or not for a multiple-choice question, a percentage otherwise. */
function scoreText(result: CheckResult, choice: boolean): string {
  if (!choice) return `${Math.round(result.score * 100)}%`;
  if (result.score >= 1) return "✓ Right";
  return "✗ Not right";
}

/** A graded answer: its score and feedback, the answer of a problem, and what a full answer covers. */
export function CheckGrade({ result, choice, solution, rubric }: { result: CheckResult; /** A multiple-choice question. */ choice: boolean; solution: string | null; rubric: string[] | null }) {
  return (
    <div className={`fit ${scoreTone(result.score)}`}>
      <strong>{result.appeal ? "Second opinion: " : ""}{scoreText(result, choice)}</strong>
      <MathText text={result.feedback} />
      {result.appeal && <span className="hint">First grade was {Math.round(result.appeal.originalScore * 100)}%; this replaces it.</span>}
      {solution && <span>The answer: <code>{solution}</code></span>}
      {rubric && (
        <details>
          <summary>What a full answer covers</summary>
          <ul className="rubric">{rubric.map((r) => <li key={r}><MathText text={r} /></li>)}</ul>
        </details>
      )}
    </div>
  );
}

/** "This grade looks wrong": what the grader missed, and the button that has another model grade the answer again. */
export function SecondOpinion({ reason, onReason, busy, estimate, onAppeal, onCancel }: { reason: string; onReason: (reason: string) => void; busy: boolean; estimate: Estimate | null | undefined; onAppeal: () => void; onCancel: () => void }) {
  return (
    <div className="second-opinion">
      <label className="field">
        <span>What did the grader miss? <em>— optional</em></span>
        <textarea rows={2} maxLength={1000} value={reason} onChange={(e) => onReason(e.target.value)} />
      </label>
      <span className="hint">A different model grades your answer again from scratch. Its grade replaces this one, even if it's lower.</span>
      <div className="actions">
        <button type="button" className="btn secondary small" disabled={busy} onClick={onAppeal}>{busy ? "Getting a second opinion…" : "Get a second opinion"}</button>
        <ActionCost estimate={estimate} />
        <button type="button" className="btn ghost small" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
