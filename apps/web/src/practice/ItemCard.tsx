import { GradedQuestion } from "../GradedQuestion.tsx";
import { MathText } from "../MathText.tsx";
import { answerInput, phoneDraft } from "./answerInput.tsx";
import { ArtImage } from "./ArtImage.tsx";
import { cardActions, cardHead, feedback, resultClass, solution } from "./itemCardParts.tsx";
import { answerChangeable } from "./itemTypes.ts";
import { SecondOpinion } from "./SecondOpinion.tsx";
import { useItemCard, type ItemCardProps } from "./useItemCard.ts";

/** What an exam's answered question says: it is kept, and (in a check, CQ2) can be changed until it is finished. */
function recordedNote(item: ItemCardProps["item"], changed: boolean): string {
  if (changed) return "✓ Answer changed. You can change it until you finish, and you'll see how you did then.";
  if (answerChangeable(item)) return "✓ Answer recorded. You can change it until you finish, and you'll see how you did then.";
  return "✓ Answer recorded. You'll see how you did when you finish.";
}

/** One practice problem: the question, where to answer it, and how the answer did. */
export function ItemCard(props: ItemCardProps) {
  const card = useItemCard(props);
  const { item, onUpdate, attempted, hints, last, error, setResult } = card;

  return (
    <article className={`item panel ${resultClass(card)}`}>
      {cardHead(card)}
      <ArtImage item={item} />
      <GradedQuestion text={item.prompt} answer={item.type === "figure" ? { given: card.response, isOpen: !card.locked, onGive: card.setResponse } : null} />

      {answerInput(card)}
      {item.variables && item.variables.length > 0 && <span className="hint">Variables: {item.variables.join(", ")}</span>}

      {/* Kept answered too (PH10), to try again with; a multiple-choice problem, answered once, takes none. */}
      {!item.exam && item.type !== "figure" && !(item.type === "choice" && item.solution) && phoneDraft(card)}
      {cardActions(card)}

      {hints > 0 && (
        <ul className="hints">
          {item.hints.slice(0, hints).map((h) => <li key={h}><MathText text={h} /></li>)}
        </ul>
      )}
      {last && last.feedback && feedback(card, last)}
      {/* Always there in an exam, so what it says when an answer is recorded or changed is announced. */}
      {item.exam && <p className="hint" aria-live="polite">{attempted ? recordedNote(item, card.changed) : null}</p>}
      {!item.exam && <SecondOpinion
        key={item.attempts.filter((a) => a.kind === "answer").length}
        item={item}
        onUpdate={(i) => {
          setResult(null);
          onUpdate(i);
        }}
      />}
      {error && <p className="alert error">{error}</p>}
      {item.solution && solution(card)}
    </article>
  );
}
