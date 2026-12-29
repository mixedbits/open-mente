import type { ReactNode } from "react";
import type { DueCard, PracticeItem, SessionView } from "../api.ts";
import { standing } from "../GoalHome.tsx";
import { mixUp } from "./steps.ts";

/** What the lesson holds, one line for each part. */
function lessonContents({ session, dueCards, items, reviewItems }: { session: SessionView; dueCards: DueCard[]; items: PracticeItem[]; reviewItems: PracticeItem[] }) {
  const bp = session.blueprint;
  return (
    <ul className="rubric">
      {dueCards.length > 0 && <li>Warm-up: {dueCards.length} flashcard{dueCards.length === 1 ? "" : "s"} from what you've studied</li>}
      {session.lesson?.guided && <li>Reading: {session.lesson.title}, the course's own pages with your tutor beside them{session.lesson.workedExamples.length ? `, then ${session.lesson.workedExamples.length} worked example${session.lesson.workedExamples.length === 1 ? "" : "s"}` : ""}</li>}
      {session.lesson && !session.lesson.guided && <li>Explanation: {session.lesson.title}{session.lesson.workedExamples.length ? ` (${session.lesson.workedExamples.length} worked examples)` : ""}</li>}
      {session.lesson?.checkQuestions.length ? <li>Check: {session.lesson.checkQuestions.length} question{session.lesson.checkQuestions.length === 1 ? "" : "s"}{session.lesson.checkQuestions.some((q) => q.kind === "problem") ? ", mostly problems to work out" : " in your own words"}</li> : null}
      {items.length > 0 && <li>Practice: {items.length} checked problems</li>}
      {items.length === 0 && session.practicePending && <li>Practice: about {bp.practiceCount} checked problems, made when you get to them</li>}
      {reviewItems.length > 0 && <li>Review: {reviewItems.length} problems from {session.reviewConcept?.title}</li>}
      {bp.remediation.length > 0 && <li>Goes back over: {bp.remediation.map(mixUp).join("; ")}</li>}
      {!bp.focus && <li>Everything on your roadmap is proficient or mastered. This lesson is reviews only.</li>}
      {bp.context && <li>Your focus: {bp.context}</li>}
    </ul>
  );
}

/** A lesson that is ready and not started: what it holds, and Start. */
export function lessonOverview({ session, dueCards, items, reviewItems, busy, onStart, modeChoice, startHeld = false, onDifferent }: {
  session: SessionView;
  dueCards: DueCard[];
  items: PracticeItem[];
  reviewItems: PracticeItem[];
  busy: boolean;
  onStart: () => void;
  /** Guided by the reading · Written for me (GU2), when the lesson has a reading. */
  modeChoice?: ReactNode;
  /** Start waits while the lesson is being set up the other way. */
  startHeld?: boolean;
  /** Have a different lesson built in its place (RM1); absent where that isn't offered. */
  onDifferent?: (() => void) | undefined;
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
        {modeChoice}
      </div>
      <div className="cta">
        <button type="button" className="btn" disabled={busy || startHeld} onClick={onStart}>
          {busy ? "Starting…" : "Start"}
        </button>
        {onDifferent && <button type="button" className="link" disabled={busy} onClick={onDifferent}>Make a different lesson…</button>}
      </div>
    </div>
  );
}
