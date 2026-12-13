import { goalFormActions } from "./goalForm/actions.ts";
import { deleteSection, documentProblem, rebuildNotice, saveActions } from "./goalForm/ending.tsx";
import { gradeSection, levelSection } from "./goalForm/level.tsx";
import { documentSection, pageHead, timeSection, tutorSection, wantSection } from "./goalForm/sections.tsx";
import { useGoalForm, type GoalFormProps } from "./goalForm/state.ts";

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

      {!editing && documentSection(form)}

      {timeSection(form)}

      {/* A research space's level is chosen on its own page (D66), and it has no roadmap to plan for one. */}
      {!editing?.space && gradeSection(form)}
      {levelSection(form)}

      {tutorSection(form)}

      {rescoped && rebuildNotice()}
      {error && <p className="alert error" role="alert">{error}</p>}
      {saveActions(form)}

      {editing && deleteSection(form, actions)}
    </form>
  );
}
