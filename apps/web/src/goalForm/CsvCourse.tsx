import { ROLE_LABELS, resourcesOf, type CsvRole, type CsvTable, type ReadCourse } from "../courseCsv.ts";

const ROLES = Object.keys(ROLE_LABELS) as CsvRole[];

/**
 * A CSV read as a course (SC1): the role guessed for each column, to correct, above its rows; what keeps the
 * course from being made; and the rows left out. Nothing is made until the goal is created.
 */
export function CsvCourse({ table, roles, read, onRoles, onText }: { table: CsvTable; roles: CsvRole[]; read: ReadCourse; onRoles: (roles: CsvRole[]) => void; onText: () => void }) {
  const skipped = new Map(read.skipped.map((s) => [s.row, s.why]));
  const links = table.rows.reduce((n, r) => n + resourcesOf(r, roles).length, 0);
  return (
    <div className="csv-course">
      <p className="hint" role="status">
        Read as a course: {read.lessons} lesson{read.lessons === 1 ? "" : "s"}
        {read.outline.groups.length > 1 ? ` in ${read.outline.groups.length} groups` : ""}, in the CSV's order. The roadmap is made from
        these rows, with no model. Check what each column is.{" "}
        <button type="button" className="link" onClick={onText}>Use it as text instead</button>
      </p>
      {read.problems.length > 0 && (
        <ul className="error-text" role="alert">
          {read.problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      <div className="md-table-wrap">
        <table className="md-table csv-table">
          <thead>
            <tr>
              <th />
              {table.header.map((h, c) => (
                <th key={c} scope="col">
                  <label>
                    <span className="csv-header">{h}</span>
                    <select value={roles[c]} onChange={(e) => onRoles(roles.map((r, i) => (i === c ? (e.target.value as CsvRole) : r)))}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                    </select>
                  </label>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => (
              <tr key={i} className={skipped.has(i + 2) ? "csv-skipped" : undefined}>
                <th scope="row" className="muted">{i + 2}</th>
                {row.map((cell, c) => (
                  <td key={c} className={roles[c] === "resource" ? "csv-link" : roles[c] === "unused" ? "muted" : undefined} title={roles[c] === "resource" ? cell : undefined}>
                    {cell}
                  </td>
                ))}
                {skipped.has(i + 2) && <td className="hint">{skipped.get(i + 2)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {links > 0 && <p className="hint">Its {links} link{links === 1 ? " is" : "s are"} kept in the CSV, not downloaded yet: each lesson is written from its row.</p>}
    </div>
  );
}
