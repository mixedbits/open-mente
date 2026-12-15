import type { ConceptHistory } from "../api.ts";
import { shortDay } from "./scoreWorking.ts";

type Change = ConceptHistory["changes"][number];

/** The chart's drawing box; it scales to the page's width. */
const WIDTH = 560;
const HEIGHT = 150;
const PAD = { left: 34, right: 12, top: 22, bottom: 22 };
/** The mark proficiency takes (D126). */
const MARK = 0.8;

const percent = (x: number): string => `${Math.round(x * 100)}%`;
const LEVEL_NAME: Record<"proficient" | "mastered", string> = { proficient: "Proficient", mastered: "Mastered" };

/** A level change in a few words: "Proficient", "Mastered", "Dropped to proficient", "Dropped a level". */
export function changeLabel(c: Pick<Change, "from" | "to">): string {
  if (c.to === "mastered") return "Mastered";
  if (c.to === "proficient" && c.from === null) return "Proficient";
  if (c.to === "proficient") return "Dropped to proficient";
  return "Dropped a level";
}

/** A change that lost a level (mastered to proficient, or proficient to none). */
const isDrop = (c: Pick<Change, "from" | "to">): boolean => c.from === "mastered" || (c.from === "proficient" && c.to === null);

/** The changes of level in a line, with their days: "Proficient on 12 Dec · Mastered on 16 Dec". */
export function changesText(changes: readonly Change[]): string | null {
  if (!changes.length) return null;
  return changes.map((c) => `${changeLabel(c)} on ${shortDay(c.ts)}`).join(" · ");
}

/** What a moment's hover says: its day, the answers given then, the score after and the level. */
export function pointTitle(p: ConceptHistory["points"][number]): string {
  const parts = [shortDay(p.ts)];
  if (p.scores.length) parts.push(`answered ${p.scores.map(percent).join(", ")}`);
  if (p.estimate !== null) parts.push(`score ${percent(p.estimate)}`);
  if (p.level) parts.push(LEVEL_NAME[p.level]);
  return parts.join(" · ");
}

const xOf = (i: number, n: number): number => PAD.left + (n === 1 ? 0 : (i * (WIDTH - PAD.left - PAD.right)) / (n - 1));
const yOf = (score: number): number => PAD.top + (1 - Math.min(1, Math.max(0, score))) * (HEIGHT - PAD.top - PAD.bottom);

/** The score's line: a path through every moment that has a score. */
function scorePath(points: ConceptHistory["points"]): string {
  const n = points.length;
  return points
    .flatMap((p, i) => (p.estimate === null ? [] : [`${xOf(i, n).toFixed(1)},${yOf(p.estimate).toFixed(1)}`]))
    .map((xy, k) => `${k === 0 ? "M" : "L"}${xy}`)
    .join(" ");
}

/** Labels too close to the one before go a line lower, so two changes close together don't write over each other. */
function labelRows<M extends { x: number }>(marks: M[]): (M & { row: number })[] {
  const placed: (M & { row: number })[] = [];
  for (const m of marks) {
    const before = placed.at(-1);
    let row = 0;
    if (before && m.x - before.x < 110 && before.row === 0) row = 1;
    placed.push({ ...m, row });
  }
  return placed;
}

/**
 * A concept's history (GI5): its score over time as a line, the answers given at each moment as dots, the 80% mark,
 * and the moments it became Proficient or Mastered or dropped a level, read from the evidence as the levels are.
 * Moments are evenly spaced, oldest at the left; the first and last days are named under it.
 */
export function ConceptHistoryChart({ history }: { history: ConceptHistory }) {
  const { points } = history;
  if (points.length < 2) return null;
  const n = points.length;
  const shownFrom = points[0]!.ts;
  // Changes of level within the moments shown, at their place on the line.
  const marks = labelRows(history.changes.flatMap((c) => {
    const i = points.findIndex((p) => p.ts === c.ts);
    return i < 0 ? [] : [{ c, x: xOf(i, n) }];
  }));
  const summary = changesText(history.changes);
  return (
    <figure className="concept-history">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`Your score over time, from ${shortDay(shownFrom)}${summary ? `. ${summary}` : ""}`}>
        <line className="axis" x1={PAD.left} x2={WIDTH - PAD.right} y1={yOf(0)} y2={yOf(0)} />
        <line className="mark" x1={PAD.left} x2={WIDTH - PAD.right} y1={yOf(MARK)} y2={yOf(MARK)} />
        <text className="tick" x={PAD.left - 6} y={yOf(MARK) + 4} textAnchor="end">80%</text>
        <text className="tick" x={PAD.left - 6} y={yOf(0) + 4} textAnchor="end">0</text>
        {marks.map(({ c, x, row }, k) => (
          <g key={k} className={isDrop(c) ? "level-change drop" : "level-change"}>
            <line x1={x} x2={x} y1={PAD.top - 4} y2={yOf(0)} />
            <text x={x} y={PAD.top - 8 + row * 12} textAnchor={x > WIDTH * 0.75 ? "end" : "start"}>{changeLabel(c)}</text>
          </g>
        ))}
        {points.flatMap((p, i) => p.scores.map((s, k) => <circle key={`${i}-${k}`} className="answer" cx={xOf(i, n)} cy={yOf(s)} r={3} />))}
        <path className="score" d={scorePath(points)} />
        {/* Hover: each moment's day, answers, score and level. */}
        {points.map((p, i) => (
          <rect key={i} className="hit" x={xOf(i, n) - 6} y={PAD.top} width={12} height={HEIGHT - PAD.top - PAD.bottom}>
            <title>{pointTitle(p)}</title>
          </rect>
        ))}
        <text className="tick" x={PAD.left} y={HEIGHT - 6}>{shortDay(shownFrom)}</text>
        <text className="tick" x={WIDTH - PAD.right} y={HEIGHT - 6} textAnchor="end">{shortDay(points[n - 1]!.ts)}</text>
      </svg>
      <figcaption className="hint">
        Your score over time (the line) and your answers (the dots).{summary ? ` ${summary}.` : ""}
      </figcaption>
    </figure>
  );
}
