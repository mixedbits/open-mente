import { useEffect, useRef } from "react";
import { goalFormActions } from "./goalForm/actions.ts";
import { deleteSection, documentProblem, rebuildNotice, saveActions } from "./goalForm/ending.tsx";
import { gradeSection, levelSection, targetSection } from "./goalForm/level.tsx";
import { deadlineSection, documentSection, pageHead, startSection, timeSection, tutorSection, wantSection } from "./goalForm/sections.tsx";
import { useGoalForm, type GoalFormProps, type GoalFormState } from "./goalForm/state.ts";

/** Onboarding step 3, "New goal", and "Edit goal": what you want to learn, why, and how far. */
export function GoalForm(props: GoalFormProps) {
  const form = useGoalForm(props);
  const actions = goalFormActions(form);
  const { editing, docProblem, rescoped, error } = form;

  if (docProblem) return documentProblem(form);

  return (
    <form className="page" onSubmit={(e) => void actions.submit(e)}>
      {pageHead(form)}

      {wantSection(form)}

      {editing ? (
        <>
          {timeSection(form)}
          {/* A research space's level is chosen on its own page (D66), and it has no roadmap to plan for one. */}
          {!editing.space && gradeSection(form)}
          {levelSection(form)}
          {tutorSection(form)}
        </>
      ) : (
        <>
          {startSection(form)}
          <MoreOptions form={form} />
        </>
      )}

      {rescoped && rebuildNotice()}
      {error && <p className="alert error" role="alert">{error}</p>}
      {saveActions(form)}

      {editing && deleteSection(form, actions)}
    </form>
  );
}

/**
 * What a new goal does well without: closed, so that the first one isn't a page of questions, with what is in it named.
 * Open from the start when a draft has something in it.
 */
function MoreOptions({ form }: { form: GoalFormState }) {
  const box = useRef<HTMLDetailsElement>(null);
  const { error, sourceText, pdf, pdfLost, deadline, grade, namedGrade, target, targetNote, mode, noOutsideHelp } = form;
  const isUsed = useRef(!!sourceText || !!pdf || pdfLost || !!deadline || (!!grade && !namedGrade) || target !== "working" || !!targetNote || mode !== "relaxed" || noOutsideHelp);
  // What is wrong may be in it: a course's table that can't be read.
  useEffect(() => {
    if (error && box.current) box.current.open = true;
  }, [error]);
  return (
    // A field in it that isn't right is shown when the goal is saved, rather than nothing seeming to happen.
    <details ref={box} className="advanced more-options" open={isUsed.current} onInvalidCapture={() => box.current && (box.current.open = true)}>
      <summary>More options <span className="hint">a textbook or syllabus to start from, a deadline, a grade, how far to go</span></summary>
      {documentSection(form)}
      {deadlineSection(form)}
      {gradeSection(form)}
      {targetSection(form)}
      {tutorSection(form)}
    </details>
  );
}
