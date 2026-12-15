import { GRADES, gradeOptionLabel, LEVELS } from "./api.ts";

/** The choices of a Grade menu: the school grades, then the levels past school (D127). */
export function GradeOptions() {
  return (
    <>
      <optgroup label="School">
        {GRADES.map((g) => (
          <option key={g} value={g}>{gradeOptionLabel(g)}</option>
        ))}
      </optgroup>
      <optgroup label="Past school">
        {LEVELS.map((g) => (
          <option key={g} value={g}>{gradeOptionLabel(g)}</option>
        ))}
      </optgroup>
    </>
  );
}
