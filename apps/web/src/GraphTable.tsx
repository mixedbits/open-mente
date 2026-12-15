import { type Fit, type FitKind } from "./graphFit.ts";
import { InlineText } from "./MathText.tsx";

/** The fits offered, as they are named. */
const FITS: { kind: FitKind; name: string }[] = [
  { kind: "linear", name: "Line" },
  { kind: "quadratic", name: "Parabola (quadratic)" },
  { kind: "exponential", name: "Exponential" },
  { kind: "power", name: "Power" },
];

/** What a fit says under the table: its equation and r², or why it couldn't be made. */
function FitSaid({ fit }: { fit: Fit | string }) {
  if (typeof fit === "string") return <p className="error-text">{fit}</p>;
  return (
    <p className="hint graph-fit" aria-live="polite">
      <InlineText text={`$${fit.tex}$, $r^2 = ${fit.r2.toFixed(4)}$`} />
    </p>
  );
}

/**
 * A table of x and y values (GC4): typed, or pasted from a spreadsheet, one pair a line. Its points are drawn on the
 * graph, and a curve can be fitted to them by least squares.
 */
export function GraphTable({ text, onText, points, unread, kind, onKind, fit }: {
  text: string;
  onText: (t: string) => void;
  points: number;
  unread: string[];
  kind: FitKind | "";
  onKind: (k: FitKind | "") => void;
  fit: Fit | string | null;
}) {
  return (
    <div className="graph-table">
      <textarea rows={5} value={text} spellCheck={false} placeholder={"x\ty\n1\t2.1\n2\t3.9\n3\t6.2"} aria-label="Table of x and y values" onChange={(e) => onText(e.target.value)} />
      <div className="graph-table-fit">
        <span className="hint">{points === 1 ? "1 point." : `${points} points.`}</span>
        <select value={kind} aria-label="Fit a curve" onChange={(e) => onKind(e.target.value as FitKind | "")}>
          <option value="">No curve fitted</option>
          {FITS.map((f) => (
            <option key={f.kind} value={f.kind}>{f.name}</option>
          ))}
        </select>
      </div>
      {fit && <FitSaid fit={fit} />}
      {unread.length > 0 && <p className="hint">Not read (a pair of numbers a line): {unread.slice(0, 3).join("; ")}</p>}
    </div>
  );
}
