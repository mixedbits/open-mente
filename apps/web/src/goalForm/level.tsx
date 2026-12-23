import { gradeLabel, type Grade } from "../api.ts";
import { GradeOptions } from "../GradeOptions.tsx";
import { InlineText } from "../MathText.tsx";
import { RaiseTarget } from "../RaiseTarget.tsx";
import { Options } from "./Options.tsx";
import { STARTS, TARGETS } from "./options.ts";
import type { GoalFormState } from "./state.ts";

/** "Grade": the school grade, or the level past school (D127), the goal is taught at. */
export function gradeSection(form: GoalFormState) {
  const { learnerGrade, grade, setGrade, setGradeTouched } = form;
  return (
    <div className="section">
      <h2>Grade</h2>
      <label className="field">
        <span>Teach this at <em>optional</em></span>
        <select value={grade} onChange={(e) => (setGradeTouched(true), setGrade(e.target.value as Grade | ""))}>
          <option value="">{learnerGrade ? `The learner's grade (${gradeLabel(learnerGrade)})` : "No particular grade"}</option>
          <GradeOptions />
        </select>
      </label>
      <p className="hint">Lessons, problems and feedback are written for a student at that grade, or in college, graduate school or adult learning. It applies to lessons made from now on.</p>
    </div>
  );
}

/** A started goal's level: the target it was planned for, and the way to raise it. */
function startedLevel(form: GoalFormState) {
  const { editing, extension, onRaised, onProposalChanged } = form;
  return (
    <div className="section">
      {/* A space's level is its depth, and the chooser below says which one it's at. */}
      <h2>{editing!.space ? "Depth" : "Level"}</h2>
      {!editing!.space && (
        <p className="hint">
          Target: <strong>{TARGETS.find((t) => t.value === editing!.targetLevel)?.label}</strong>
          {editing!.targetNote ? <> (<InlineText text={editing!.targetNote} />)</> : ""}. Your roadmap was planned for this level.
        </p>
      )}
      <RaiseTarget goal={editing!} pending={extension} onApproved={() => onRaised?.()} onChanged={() => onProposalChanged?.()} />
      <p className="hint">Where you started no longer applies: your roadmap now goes by what you've shown in practice and checks.</p>
    </div>
  );
}

/** Where the learner is starting. */
export function startField({ start, setStart, startNote, setStartNote }: GoalFormState) {
  return (
    <fieldset className="field">
      <legend>Where you're starting <em>— optional; if you skip it, the plan starts with a short review of the basics</em></legend>
      <div className="pills" role="radiogroup">
        {STARTS.map((s) => (
          <label key={s.label} className={`pill ${start === s.value ? "selected" : ""}`}>
            <input type="radio" name="start" checked={start === s.value} onChange={() => setStart(s.value)} />
            {s.label}
          </label>
        ))}
      </div>
      {start && (
        <input value={startNote} maxLength={500} placeholder="Anything specific? e.g. took Calc II five years ago" onChange={(e) => setStartNote(e.target.value)} />
      )}
    </fieldset>
  );
}

function targetField({ target, setTarget, targetNote, setTargetNote }: GoalFormState) {
  return (
    <fieldset className="field">
      <legend>How good you want to get</legend>
      <Options name="target" value={target} options={TARGETS} onChange={setTarget} />
      <input value={targetNote} maxLength={500} placeholder="What would prove it? e.g. read ML papers without stalling" onChange={(e) => setTargetNote(e.target.value)} />
    </fieldset>
  );
}

/** The level of a goal not started yet: where you're starting, and how good you want to get. */
function levelChoices(form: GoalFormState) {
  return (
    <div className="section">
      <h2>Level</h2>
      {startField(form)}
      {targetField(form)}
    </div>
  );
}

/** A new goal's target, on its own. */
export function targetSection(form: GoalFormState) {
  return (
    <div className="section">
      <h2>How far</h2>
      {targetField(form)}
    </div>
  );
}

/** "Level": fixed once the goal is started, chosen before that; a research space has none here. */
export function levelSection(form: GoalFormState) {
  if (form.editing?.space) return null;
  if (form.started) return startedLevel(form);
  return levelChoices(form);
}
