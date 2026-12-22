import { dueIn, fileKey, matchCourseFiles, ROLE_LABELS, resourcesOf, type CsvRole, type CsvTable, type ReadCourse } from "../courseCsv.ts";
import { COURSE_ACCEPT } from "../fileText.ts";

const ROLES = Object.keys(ROLE_LABELS) as CsvRole[];

/**
 * A CSV read as a course (SC1): the role guessed for each column, to correct, above its rows; what keeps the
 * course from being made; and the rows left out. Nothing is made until the goal is created.
 */
export function CsvCourse({ table, roles, read, files, lost = [], onFiles, onRoles, onText }: { table: CsvTable; roles: CsvRole[]; read: ReadCourse; files: File[]; /** Files chosen in this draft before the app was closed: to be chosen again. */ lost?: string[]; onFiles: (files: File[]) => void; onRoles: (roles: CsvRole[]) => void; onText: () => void }) {
  const skipped = new Map(read.skipped.map((s) => [s.row, s]));
  const links = table.rows.reduce((n, r) => n + resourcesOf(r, roles).filter((a) => !fileKey(a)).length, 0);
  const { matched, unnamed, missing } = matchCourseFiles(read.outline, files);
  const named = matched.length + missing.length;
  /** Files chosen before the app closed that a row still names (one no row names wasn't to be kept anyway). */
  const again = lost.filter((n) => missing.some((m) => fileKey(m) === fileKey(n)));
  /** More files chosen: one of the same name replaces the one chosen before. */
  const add = (more: File[]) => onFiles([...files.filter((f) => !more.some((m) => fileKey(m.name) === fileKey(f.name))), ...more]);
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
              <tr key={i} className={skipped.has(i + 2) && !skipped.get(i + 2)!.kept ? "csv-skipped" : undefined}>
                <th scope="row" className="muted">{i + 2}</th>
                {row.map((cell, c) => (
                  <td key={c} className={roles[c] === "resource" ? "csv-link" : roles[c] === "unused" ? "muted" : undefined} title={roles[c] === "resource" ? cell : undefined}>
                    {cell}
                    {/* The day it was read as, to check. */}
                    {roles[c] === "due" && dueIn(cell) && dueIn(cell) !== cell && <span className="hint"> → {dueIn(cell)}</span>}
                  </td>
                ))}
                {skipped.has(i + 2) && <td className="hint">{skipped.get(i + 2)!.why}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {links > 0 && <p className="hint">Its {links} link{links === 1 ? " is" : "s are"} kept in the CSV, not downloaded yet: each lesson is written from its row.</p>}
      {/* SC2c: the files its rows name, chosen here, are kept for those rows once the goal is made. */}
      {(named > 0 || files.length > 0) && (
        <div className="csv-files">
          {again.length > 0 && (
            <p className="hint" role="status">
              Choose {again.join(", ")} again: files aren't kept after the app closes.{" "}
              <button type="button" className="link" onClick={() => onFiles([])}>Go on without {again.length === 1 ? "it" : "them"}</button>
            </p>
          )}
          <p className="hint">
            {named > 0 ? `Its rows name ${named} file${named === 1 ? "" : "s"}. Choose ${named === 1 ? "it" : "them"} here to keep ${named === 1 ? "it" : "them"} for ${named === 1 ? "its lessons" : "their lessons"}, read once you download the course's resources.` : "No row names these files."}{" "}
            <label className="btn ghost small file-pick">
              <input
                type="file"
                multiple
                accept={COURSE_ACCEPT}
                onChange={(e) => {
                  const more = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (more.length) add(more);
                }}
              />
              Choose the files
            </label>
          </p>
          {matched.length > 0 && (
            <p className="hint" role="status">
              Kept for their rows: {matched.map((f) => f.name).join(", ")}.{" "}
              <button type="button" className="link" onClick={() => onFiles([])}>Clear the files</button>
            </p>
          )}
          {unnamed.length > 0 && <p className="hint">No row names {unnamed.map((f) => f.name).join(", ")}: {unnamed.length === 1 ? "it isn't" : "they aren't"} kept.</p>}
          {missing.length > 0 && files.length > 0 && <p className="hint">Not chosen: {missing.join(", ")}. {missing.length === 1 ? "Its row waits" : "Their rows wait"} for Add the file on the course's page.</p>}
        </div>
      )}
    </div>
  );
}
