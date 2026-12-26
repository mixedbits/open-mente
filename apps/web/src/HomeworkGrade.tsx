import { useState } from "react";
import * as api from "./api.ts";
import { ActionCost, useActionEstimates } from "./CostEstimate.tsx";
import { MathText } from "./MathText.tsx";
import { CheckGrade, submitLabel } from "./session/checkParts.tsx";

/** Submit under a homework question, and how the answer went (HW6): graded as a check's is, without its solution. */
export function HomeworkGrade({ assignment, k, working, grade, onGraded }: { assignment: number; /** The question's key. */ k: string; working: string; grade: api.HomeworkGrade | null; onGraded: (grade: api.HomeworkGrade) => void }) {
  const costs = useActionEstimates();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onGraded(await api.gradeHomework(assignment, k, working.trim()));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="actions">
        <button type="button" className="btn small" disabled={busy || !working.trim()} onClick={() => void submit()}>{submitLabel(busy, false, !!grade)}</button>
        <ActionCost estimate={costs?.grade} />
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div aria-live="polite">
        {grade && (<>
          {grade.score === null ? (
            <div className="fit warn">
              <strong>Not graded</strong>
              <MathText text={grade.feedback} />
            </div>
          ) : (
            <CheckGrade result={{ index: 0, answer: grade.answer, score: grade.score, feedback: grade.feedback, misconception: null }} choice={false} solution={null} rubric={null} />
          )}
          {!busy && grade.answer !== working.trim() && <p className="hint">You have changed your answer since.</p>}
        </>)}
      </div>
    </>
  );
}
