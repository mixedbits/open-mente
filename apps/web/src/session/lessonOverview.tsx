import type { DueCard, Estimate, PracticeItem, SessionView } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { standing } from "../GoalHome.tsx";
import { FocusBox } from "./FocusBox.tsx";
import { mixUp } from "./steps.ts";

/** What the lesson holds, one line for each part. */
function lessonContents({ session, dueCards, items, reviewItems }: { session: SessionView; dueCards: DueCard[]; items: PracticeItem[]; reviewItems: PracticeItem[] }) {
  const bp = session.blueprint;
  return (
    <ul className="rubric">
      {dueCards.length > 0 && <li>Warm-up: {dueCards.length} flashcard{dueCards.length === 1 ? "" : "s"} from what you've studied</li>}
      {session.lesson && <li>Explanation: {session.lesson.title}{session.lesson.workedExamples.length ? ` (${session.lesson.workedExamples.length} worked examples)` : ""}</li>}
      {session.lesson?.checkQuestions.length ? <li>Check: {session.lesson.checkQuestions.length} question{session.lesson.checkQuestions.length === 1 ? "" : "s"}{session.lesson.checkQuestions.some((q) => q.kind === "problem") ? ", mostly problems to work out" : " in your own words"}</li> : null}
      {items.length > 0 && <li>Practice: {items.length} checked problems</li>}
      {items.length === 0 && session.practicePending && <li>Practice: about {bp.practiceCount} checked problems, made when you get to them</li>}
      {reviewItems.length > 0 && <li>Review: {reviewItems.length} problems from {session.reviewConcept?.title}</li>}
      {bp.remediation.length > 0 && <li>Goes back over: {bp.remediation.map(mixUp).join("; ")}</li>}
      {!bp.focus && <li>Everything on your roadmap is mastered. This lesson is reviews only.</li>}
      {bp.context && <li>Your focus: {bp.context}</li>}
    </ul>
  );
}

/** A lesson that is ready and not started: what it holds, Start, and the way to have a different one made. */
export function lessonOverview({ session, dueCards, items, reviewItems, busy, different, focusText, cost, onStart, onDifferent, onFocusText, onRemake }: {
  session: SessionView;
  dueCards: DueCard[];
  items: PracticeItem[];
  reviewItems: PracticeItem[];
  busy: boolean;
  /** "Make a different lesson…" is open. */
  different: boolean;
  focusText: string;
  /** What preparing a lesson takes. */
  cost: Estimate | undefined;
  onStart: () => void;
  onDifferent: () => void;
  onFocusText: (text: string) => void;
  onRemake: () => void;
}) {
  const bp = session.blueprint;
  return (
    <div className="panel next stacked">
      <div>
        <h2>Today's lesson · about {bp.minutes} minutes</h2>
        {/* Not the first lesson on this concept: say so, and why there is another. (A refresher is one by nature.) */}
        {!bp.refresh && session.prior && session.prior.lessons > 0 && session.prior.estimate !== null && (
          <p className="muted">
            Lesson {session.prior.lessons + 1} on this concept. Your work on it so far is at {standing(session.prior.estimate, false)}, so this is a new lesson on the same
            concept: it goes back over what was shaky rather than repeating the last.
          </p>
        )}
        {lessonContents({ session, dueCards, items, reviewItems })}
      </div>
      <div className="cta">
        <button type="button" className="btn" disabled={busy} onClick={onStart}>
          {busy ? "Starting…" : "Start"}
        </button>
        <button type="button" className="link push-end" disabled={busy} onClick={onDifferent}>
          Make a different lesson…
        </button>
      </div>
      {different && (
        <div className="different-session">
          {bp.focus && <FocusBox value={focusText} onChange={onFocusText} />}
          <div className="actions">
            <button type="button" className="btn secondary small" disabled={busy} onClick={onRemake}>Make it</button>
            <ActionCost estimate={cost} />
          </div>
        </div>
      )}
    </div>
  );
}
