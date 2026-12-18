import { spentText, type TutorTurnView } from "./api.ts";

/** What a turn that failed was, said plainly: the question that wasn't answered, or the change that wasn't made. */
function whatFailed(turn: TutorTurnView): string {
  if (turn.kind === "change") return `The change “${turn.asked}” wasn't made`;
  return `“${turn.asked}” wasn't finished`;
}

/**
 * A tutor's turn that failed (JB1), shown when the conversation is opened again or once it fails here: what it was,
 * why, and what it spent, with a way to try again. A question is put back in the box (its cost is shown there before
 * it is asked); a change offered under a reply is offered there again.
 */
export function TurnFailed({ turn, onAgain }: { turn: TutorTurnView; /** Put the question back in the box. */ onAgain: () => void }) {
  return (
    <div className="turn-failed" role="alert">
      <span>
        {whatFailed(turn)}: {turn.error ?? "it stopped."} {spentText(turn.spent)}
      </span>
      {turn.kind === "change" ? <span className="hint">Press Make this change under the reply to try again.</span> : <button type="button" className="link" onClick={onAgain}>Ask it again</button>}
    </div>
  );
}

/** Where a reply waits for the tutor's last request to finish (JB1). */
export const WAITING_TEXT = "Waiting for your last request to finish";
