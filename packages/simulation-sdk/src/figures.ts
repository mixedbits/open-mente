/** Structural subset of FigureFactory's renderFigure result. Plugins own their renderer and theme. */
type Drawing = { ok: true; svg: string } | { ok: false };

/** Give each adapter the same public frame without handing it the rest of the recording. */
export function figureAt<Frame, View>(
  frames: readonly Frame[],
  step: number,
  adapters: {
    draw: (frame: Frame) => Drawing;
    project: (frame: Frame, step: number) => View;
    describe: (view: View) => string;
  },
) {
  if (!Number.isSafeInteger(step) || step < 0 || step >= frames.length || !Object.hasOwn(frames, step))
    throw new RangeError("Unknown figure step");
  const frame = frames[step]!;
  const view = adapters.project(frame, step);
  const words = adapters.describe(view);
  if (!words.trim()) throw new Error("Expected a figure description");
  const drawing = adapters.draw(frame);
  if (!drawing.ok) throw new Error("Could not render the figure");
  return { view, still: { svg: drawing.svg, words } };
}

export const tableStyles = `
.sim-data{width:100%;table-layout:fixed;border-collapse:collapse;font:inherit;font-variant-numeric:tabular-nums}
.sim-data th,.sim-data td{padding:10px 5px;border-bottom:1px solid color-mix(in srgb,currentColor 12%,transparent);overflow-wrap:anywhere;text-align:right}
.sim-data th:first-child,.sim-data td:first-child{text-align:left}
.sim-data th{font-size:12px;font-weight:600;opacity:.8;padding-block:6px}
.sim-data td[data-bar]{position:relative;font-weight:600}
.sim-data td[data-bar]::after{content:"";position:absolute;inset: auto 5px 4px;height:3px;border-radius:3px;background:linear-gradient(to right,var(--sim-accent,currentColor) var(--bar-width),color-mix(in srgb,currentColor 12%,transparent) 0)}
`;

type Column<Row> = {
  label: string;
  value: (row: Row) => string | number;
  /** Bar lengths use the largest visible value in this column. Non-numeric cells show text only. */
  bars?: boolean;
};

/** Native table with optional inline bars. Never interpret cell or heading text as markup. */
export function dataTable<Row>(label: string, columns: readonly Column<Row>[]) {
  if (!label.trim() || !columns.length) throw new Error("Expected a table name and columns");
  const element = document.createElement("table");
  element.className = "sim-data";
  element.setAttribute("aria-label", label);
  const header = element.createTHead().insertRow();
  for (const column of columns) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = column.label;
    header.append(th);
  }
  const body = element.createTBody();
  function update(rows: readonly Row[]) {
    const maxima = columns.map(() => 0);
    const values = rows.map((row) =>
      columns.map((column, i) => {
        const value = column.value(row);
        if (typeof value === "number") {
          if (!Number.isFinite(value) || (column.bars && value < 0)) throw new RangeError("Invalid table value");
          maxima[i] = Math.max(maxima[i]!, value);
        }
        return value;
      }),
    );
    const next = document.createDocumentFragment();
    for (const valuesOfRow of values) {
      const row = document.createElement("tr");
      valuesOfRow.forEach((value, i) => {
        const cell = row.insertCell();
        if (columns[i]!.bars && typeof value === "number") {
          const max = maxima[i]!;
          cell.dataset.bar = "";
          cell.style.setProperty("--bar-width", (max ? (value / max) * 100 : 0) + "%");
        }
        cell.textContent = String(value);
      });
      next.append(row);
    }
    body.replaceChildren(next);
  }
  return { element, update };
}
