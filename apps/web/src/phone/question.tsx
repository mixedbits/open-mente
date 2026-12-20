import { GivenFigures, MathText, type GeometryDrawn } from "../MathText.tsx";
import { GivenSketches, type SketchDrawn } from "../SketchFigure.tsx";
import { choiceAnswer } from "./choice.tsx";
import { orderAnswer } from "./order.tsx";
import { Result } from "./Result.tsx";
import type { Question } from "./types.ts";
import { questionId } from "./asked.ts";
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

/**
 * What a question asks, its geometry figures drawn by the computer (GM2): the phone has no gateway to draw them. Its
 * sketches and figures (FE4) come drawn too, as stills (SK2).
 */
function promptText(q: Question) {
  const figures = new Map<string, GeometryDrawn>();
  const sketches = new Map<string, SketchDrawn>();
  for (const shown of q.figures ?? []) {
    if ("kept" in shown) continue;
    const { block, sketch, figure, id: _id, ...drawn } = shown;
    if (sketch || figure) sketches.set(block, drawn);
    else figures.set(block, drawn);
  }
  return (
    <GivenFigures.Provider value={figures}>
      <GivenSketches.Provider value={sketches}>
        <MathText text={q.prompt} />
      </GivenSketches.Provider>
    </GivenFigures.Provider>
  );
}

/** An exam's question that has been answered (PH11): kept, and how it went is shown on the computer once the exam is finished. */
const EXAM_ANSWERED = "Answered. You can change it on your computer until you finish, and see how it went then.";

/** One question: what it asks, where it is answered, and how it went. */
/** Said on the question the computer asked to be answered here (PH12). */
export const ASKED = "Asked from your computer";

/** The card's frame: where to scroll to, and marked when the computer asked for it. */
function cardProps(q: Question, phone: PhoneState) {
  const asked = phone.asked === q.key;
  return { id: questionId(q.key), className: asked ? "panel phone-question asked" : "panel phone-question", asked };
}

export function questionCard(q: Question, phone: PhoneState) {
  if (q.exam) return examCard(q, phone);
  const { asked, ...frame } = cardProps(q, phone);
  return (
    <article key={q.key} {...frame}>
      {asked && <p className="asked-note">{ASKED}</p>}
      {promptText(q)}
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

/** A question of an open exam (PH11): answered once, and nothing of how it went until it is finished on the computer. */
function examCard(q: Question, phone: PhoneState) {
  const answered = q.answered || !!q.result?.recorded;
  const { asked, ...frame } = cardProps(q, phone);
  return (
    <article key={q.key} {...frame}>
      {asked && <p className="asked-note">{ASKED}</p>}
      {promptText(q)}
      {answered ? <p className="hint">{EXAM_ANSWERED}</p> : answerArea(q, phone)}
    </article>
  );
}
