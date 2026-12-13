import { MathText } from "../MathText.tsx";
import { choiceAnswer } from "./choice.tsx";
import { orderAnswer } from "./order.tsx";
import { Result } from "./Result.tsx";
import type { Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";
import { writtenAnswer } from "./written.tsx";

/** Where a question is answered: by its kind, or a note that it is answered on the computer. */
function answerArea(q: Question, phone: PhoneState) {
  if (q.result && q.answer === "choice") return <p className="hint">Answered. A multiple-choice question is answered once: its key shows with the grade.</p>;
  if (q.typed && q.answer === "choice") return choiceAnswer(q, phone);
  if (q.typed && q.answer === "order") return orderAnswer(q, phone);
  if (q.typed) return writtenAnswer(q, phone);
  return <p className="hint">{q.result ? "Answered on your computer. Try it again there if you like." : "This one is answered on your computer."}</p>;
}

/** One question: what it asks, where it is answered, and how it went. */
export function questionCard(q: Question, phone: PhoneState) {
  return (
    <article key={q.key} className="panel phone-question">
      <MathText text={q.prompt} />
      {answerArea(q, phone)}
      {q.result && <Result r={q.result} />}
      {/* Answered: tried again here as on the computer, except multiple choice, answered once (its key shows with the grade). */}
      {q.result && q.gradable && q.typed && q.answer !== "choice" && (
        <p className="hint">
          {q.key.startsWith("item:") ? "You can answer again. Your first answer is the one that counts toward mastery." : "You can answer again; your latest answer is the one that counts."}
        </p>
      )}
    </article>
  );
}
