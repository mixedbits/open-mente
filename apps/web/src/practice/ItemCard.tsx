import { MathText } from "../MathText.tsx";
import { answerInput, phoneDraft } from "./answerInput.tsx";
import { ArtImage } from "./ArtImage.tsx";
import { cardActions, cardHead, feedback, resultClass, solution } from "./itemCardParts.tsx";
import { SecondOpinion } from "./SecondOpinion.tsx";
import { useItemCard, type ItemCardProps } from "./useItemCard.ts";

/** One practice problem: the question, where to answer it, and how the answer did. */
export function ItemCard(props: ItemCardProps) {
  const card = useItemCard(props);
  const { item, onUpdate, attempted, hints, last, error, setResult } = card;

  return (
    <article className={`item panel ${resultClass(card)}`}>
      {cardHead(card)}
      <ArtImage item={item} />
      <MathText text={item.prompt} />

      {answerInput(card)}
      {item.variables && item.variables.length > 0 && <span className="hint">Variables: {item.variables.join(", ")}</span>}

      {/* Kept answered too (PH10), to try again with; a multiple-choice problem, answered once, takes none. */}
      {!item.exam && !(item.type === "choice" && item.solution) && phoneDraft(card)}
      {cardActions(card)}

      {hints > 0 && (
        <ul className="hints">
          {item.hints.slice(0, hints).map((h) => <li key={h}><MathText text={h} /></li>)}
        </ul>
      )}
      {last && last.feedback && feedback(card, last)}
      {item.exam && attempted && <p className="hint" aria-live="polite">✓ Answer recorded. You'll see how you did when you finish.</p>}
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
