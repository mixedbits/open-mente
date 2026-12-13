import { MathText } from "../MathText.tsx";
import type { Question } from "./types.ts";

type Graded = NonNullable<Question["result"]>;

/** The grade in a word or two: right, not right, or how much of it was. */
function resultText(r: Graded): string {
  const pct = `${Math.round(r.score * 100)}%`;
  if (r.correct === true) return "✓ Right";
  if (r.correct === false) {
    if (r.score > 0) return `✗ ${pct}`;
    return "✗ Not right";
  }
  return pct;
}

/** How it went, once submitted on the computer. */
export function Result({ r }: { r: Graded }) {
  const text = resultText(r);
  return (
    <div className={`phone-result ${r.correct === false || (r.correct === null && r.score < 0.6) ? "wrong" : ""}`} role="status">
      <p><strong>{text}</strong></p>
      {r.feedback && <MathText text={r.feedback} />}
    </div>
  );
}
