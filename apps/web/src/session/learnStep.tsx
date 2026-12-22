import type { ReactNode, RefObject } from "react";
import type { Estimate, SessionView } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { FormulaText } from "../MathText.tsx";
import { ReportOutcome } from "../ReportProblem.tsx";
import { LessonView } from "./LessonView.tsx";

type Reports = NonNullable<SessionView["reports"]>;

/** Highlighted passages that are no longer in the explanation: their notes are kept. */
function missingPassages(count: number) {
  return (
    <p className="hint">
      {count === 1 ? "One passage you highlighted isn't" : `${count} passages you highlighted aren't`} in this text any more (it was corrected or written again). {count === 1 ? "Its note is" : "Their notes are"} still in your notebook.
    </p>
  );
}

/** The problems the learner reported in this explanation, and what the tutor made of each. */
export function reportedProblems(reports: Reports) {
  return (
    <details className="lesson-reports">
      <summary>
        {reports.length === 1 ? "A problem you reported" : `${reports.length} problems you reported`}
        {reports.some((r) => r.edits.length) ? ": this explanation was corrected" : ""}
      </summary>
      {reports.map((r) => (
        <div key={r.ts} className="lesson-report">
          <blockquote className="quoted"><FormulaText text={r.quote} /></blockquote>
          <p className="muted">You said: {r.problem}</p>
          <ReportOutcome report={r} />
        </div>
      ))}
    </details>
  );
}

/** The explanation, and the way on to its questions. */
export function learnStep({ session, lesson, lessonText, missing, practiceNext, practiceCost, onNext, onRead, phoneButton = null, otherWay = null }: {
  session: SessionView;
  lesson: NonNullable<SessionView["lesson"]>;
  /** The explanation's own text: where notes are marked. */
  lessonText: RefObject<HTMLDivElement | null>;
  /** How many highlighted passages are no longer in the text. */
  missing: number;
  /** The next step is Practice, and its problems are still to be made. */
  practiceNext: boolean | undefined;
  practiceCost: Estimate | undefined;
  onNext: () => void;
  /** Read one of the lesson's resources in the lesson, with the tutor beside it (RL1a). */
  onRead: (source: NonNullable<SessionView["sources"]>[number]) => void;
  /** Answer on my phone, where the tutor can be shown a photo of work on paper (PT1). */
  phoneButton?: ReactNode;
  /** Back to the reading (GU4), when this was written in its place. */
  otherWay?: ReactNode;
}) {
  return (
    <>
      {otherWay}
      <div ref={lessonText}>
        <LessonView lesson={lesson} sources={session.sources ?? []} reading={session.reading ?? null} band={session.band ?? null} onRead={onRead} />
      </div>
      {missing > 0 && missingPassages(missing)}
      {(session.reports ?? []).length > 0 && reportedProblems(session.reports!)}
      <div className="actions">
        <button type="button" className="btn" onClick={onNext}>I've got it, check me</button>
        {practiceNext && <ActionCost estimate={practiceCost} />}
        {phoneButton && <span className="row-end">{phoneButton}</span>}
      </div>
    </>
  );
}
