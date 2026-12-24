import type { ReactNode } from "react";
import { LuPlus } from "react-icons/lu";
import type { CheckResult, Estimate, SessionView } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { TeachBack } from "../TeachBack.tsx";
import { CheckQuestion } from "./CheckQuestion.tsx";
import { ObjectiveResults, objectiveResults } from "./objectiveResults.tsx";
import { writesFormulas } from "./steps.ts";

type Lesson = NonNullable<SessionView["lesson"]>;

/** What the button that asks for more questions says. */
function moreLabel(busy: boolean, lesson: Lesson): string {
  if (busy) return "Writing more questions…";
  if (lesson.checkQuestions.some((q) => q.kind === "problem")) return "More problems";
  return "More check questions";
}

/** More to practise on, while checking: written now (math problems are proved first), added below. */
function moreChecks({ lesson, busy, error, cost, onMore }: { lesson: Lesson; busy: boolean; error: string | null; cost: Estimate | undefined; onMore: () => void }) {
  return (
    <div className="actions more-checks">
      <button type="button" className="btn secondary" disabled={busy} onClick={onMore}>
        <LuPlus aria-hidden="true" />
        {moreLabel(busy, lesson)}
      </button>
      <ActionCost estimate={cost} />
      <span className="hint">Practice: these don't count toward mastery.</span>
      {error && <span className="error-text" role="alert">{error}</span>}
    </div>
  );
}

/** The check: the lesson's questions, more of them on request, the teach-back, and the way on. */
export function checkStep({ session, lesson, phoneButton, moreBusy, moreError, moreCost, practiceNext, practiceCost, onAsk, onAnswered, onMore, onNext }: {
  session: SessionView;
  lesson: Lesson;
  /** The button that opens answering on the phone. */
  phoneButton: ReactNode;
  moreBusy: boolean;
  moreError: string | null;
  /** What writing more questions takes. */
  moreCost: Estimate | undefined;
  /** The next step is Practice, and its problems are still to be made. */
  practiceNext: boolean | undefined;
  practiceCost: Estimate | undefined;
  /** Put a question to the tutor. */
  onAsk: (text: string) => void;
  onAnswered: (r: CheckResult) => void;
  onMore: () => void;
  onNext: () => void;
}) {
  return (
    <>
      {/* Answering on the phone is about these questions: it sits with them. */}
      <div className="step-tools">{phoneButton}</div>
      {lesson.checkQuestions.map((q, i) => (
        <CheckQuestion key={i} sessionId={session.id} index={i} question={q.question} problem={q.kind === "problem"} options={q.kind === "choice" ? q.options : undefined} onFigure={q.kind === "figure"} worked={q.solution} correctIndex={q.correctIndex} initial={session.progress.checks.find((c) => c.index === i)} band={session.band ?? null} onAsk={onAsk} formulas={writesFormulas(session)} onAnswered={onAnswered} />
      ))}
      {/* Which objectives the answers so far have shown (GI3). */}
      <ObjectiveResults results={objectiveResults(lesson.objectives, lesson.checkQuestions, session.progress.checks)} />
      {/* More to practise on, while checking: written now (math problems are proved first), added below. */}
      {lesson.checkQuestions.length < 12 && moreChecks({ lesson, busy: moreBusy, error: moreError, cost: moreCost, onMore })}
      {session.teach && <TeachBack sessionId={session.id} concept={session.blueprint.focus?.title ?? lesson.title} initial={session.teach} />}
      <div className="actions">
        <button type="button" className="btn" onClick={onNext}>Continue</button>
        {practiceNext && (
          <>
            <ActionCost estimate={practiceCost} />
            <span className="hint">Your practice problems are made next.</span>
          </>
        )}
      </div>
    </>
  );
}
