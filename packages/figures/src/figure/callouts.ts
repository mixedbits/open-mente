/**
 * Places the labels of one drawing in columns beside it, each joined to its part by a leader. The rules are the ones
 * a textbook figure follows: labels line up in a column, none overlaps another, each sits as near the height of
 * what it names as its neighbours allow, and leaders don't cross.
 */
import type { Box, Pt } from "../svg.ts";
import { measure as measureText, wrap } from "../text.ts";
import { LEADING, TYPE } from "../theme.ts";

export type Side = "left" | "right";

export type CalloutRequest = {
  name: string;
  note?: string;
  /** A numbered step: the label starts with the number's badge and has no leader. */
  badge?: number;
  badgeColour?: string;
  anchor: Pt;
  side: Side;
};

export type Callout = {
  request: CalloutRequest;
  nameLines: string[];
  noteLines: string[];
  /** The label's text block. */
  box: Box;
  /** The leader as a line of two or three points from the label to the part; absent for a badge label. */
  leader?: Pt[];
};

export type TextStyle = { nameSize: number; noteSize: number; nameLine: number; noteLine: number; badgeRadius: number };

/** A label is set like a diagram's node: its name in the node's type, its note in the detail's. */
export const LABEL_STYLE: TextStyle = {
  nameSize: TYPE.node,
  noteSize: TYPE.detail,
  nameLine: LEADING.node,
  noteLine: LEADING.detail,
  badgeRadius: 8.5,
};

/** Space between a label and the next one in its column. */
const LABEL_GAP = 9;
/** Space between a label's text and the start of its leader. */
const LEADER_GAP = 6;
const BADGE_GAP = 6;

type Measured = { request: CalloutRequest; nameLines: string[]; noteLines: string[]; width: number; height: number };

function badgeSpace(request: CalloutRequest, style: TextStyle): number {
  if (request.badge === undefined) return 0;
  return style.badgeRadius * 2 + BADGE_GAP;
}

function measure(request: CalloutRequest, columnWidth: number, style: TextStyle): Measured {
  const textRoom = columnWidth - badgeSpace(request, style);
  const nameLines = wrap(request.name, textRoom, style.nameSize, 600, 2);
  const noteLines = request.note ? wrap(request.note, textRoom, style.noteSize, 400, 4) : [];
  let width = 0;
  for (const line of nameLines) width = Math.max(width, measureText(line, style.nameSize, 600));
  for (const line of noteLines) width = Math.max(width, measureText(line, style.noteSize));
  const height = nameLines.length * style.nameLine + noteLines.length * style.noteLine;
  return { request, nameLines, noteLines, width: width + badgeSpace(request, style), height };
}

/**
 * Whether a label sits well in a column `columnWidth` wide: its name and note whole, nothing cut to fit its lines,
 * and its note on no more than `mostNoteLines`.
 */
export function fitsColumn(request: CalloutRequest, columnWidth: number, style: TextStyle, mostNoteLines: number): boolean {
  const measured = measure(request, columnWidth, style);
  if (measured.nameLines.join(" ") !== request.name) return false;
  if (request.note === undefined) return true;
  return measured.noteLines.length <= mostNoteLines && measured.noteLines.join(" ") === request.note;
}

/** The column width the labels want: as wide as the widest name or a comfortable note line, up to `cap`. */
export function naturalColumnWidth(requests: readonly CalloutRequest[], cap: number, style: TextStyle): number {
  let widest = 0;
  for (const request of requests) {
    const extra = badgeSpace(request, style);
    widest = Math.max(widest, measureText(request.name, style.nameSize, 600) + extra);
    if (request.note) widest = Math.max(widest, Math.min(cap, measureText(request.note, style.noteSize) + extra));
  }
  return Math.min(cap, Math.ceil(widest));
}

/**
 * Tops for a column of labels: each as close to the top it wants as possible, in order, never overlapping, and all
 * between `top` and `bottom`. Labels that would collide are moved together as one block centred on what they want.
 */
export function spreadColumn(wanted: readonly number[], heights: readonly number[], top: number, bottom: number): number[] {
  type Block = { first: number; count: number; wantSum: number; height: number; top: number };
  const blocks: Block[] = [];
  for (let i = 0; i < wanted.length; i++) {
    let block: Block = { first: i, count: 1, wantSum: wanted[i]!, height: heights[i]!, top: wanted[i]! };
    while (blocks.length > 0) {
      const previous = blocks[blocks.length - 1]!;
      if (previous.top + previous.height + LABEL_GAP <= block.top) break;
      blocks.pop();
      const shift = previous.height + LABEL_GAP;
      const count = previous.count + block.count;
      const wantSum = previous.wantSum + block.wantSum - block.count * shift;
      block = { first: previous.first, count, wantSum, height: shift + block.height, top: wantSum / count };
    }
    blocks.push(block);
  }
  let floor = top;
  for (const block of blocks) {
    block.top = Math.max(block.top, floor);
    floor = block.top + block.height + LABEL_GAP;
  }
  let ceiling = bottom;
  for (let b = blocks.length - 1; b >= 0; b--) {
    const block = blocks[b]!;
    block.top = Math.min(block.top, ceiling - block.height);
    ceiling = block.top - LABEL_GAP;
  }
  const tops: number[] = [];
  for (const block of blocks) {
    let y = block.top;
    for (let k = 0; k < block.count; k++) {
      tops.push(y);
      y += heights[block.first + k]! + LABEL_GAP;
    }
  }
  return tops;
}

export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const turn = (p: Pt, q: Pt, r: Pt): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = turn(c, d, a);
  const d2 = turn(c, d, b);
  const d3 = turn(a, b, c);
  const d4 = turn(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function leadersCross(first: readonly Pt[], second: readonly Pt[]): boolean {
  for (let i = 0; i + 1 < first.length; i++) {
    for (let j = 0; j + 1 < second.length; j++) {
      if (segmentsCross(first[i]!, first[i + 1]!, second[j]!, second[j + 1]!)) return true;
    }
  }
  return false;
}

/**
 * A leader from beside the label to the part: level with the label's first line, then one turn onto a diagonal for
 * the last stretch. A leader that is already level stays a single straight line.
 */
function leaderLine(from: Pt, anchor: Pt): Pt[] {
  const rise = Math.abs(anchor.y - from.y);
  if (rise < 1.5) return [from, { x: anchor.x, y: from.y }];
  const direction = anchor.x >= from.x ? 1 : -1;
  const run = Math.abs(anchor.x - from.x);
  // The diagonal is at most as long across as it is tall, and leaves a stub of level line by the label.
  const diagonal = Math.min(rise, Math.max(0, run - 10));
  return [from, { x: anchor.x - direction * diagonal, y: from.y }, anchor];
}

export type Column = {
  side: Side;
  /** The edge of the column next to the figure: labels are set flush against it. */
  edge: number;
  width: number;
  top: number;
  bottom: number;
};

function placeColumn(measured: readonly Measured[], column: Column, style: TextStyle): Callout[] {
  const nameCentre = style.nameLine / 2;
  const wanted = measured.map((entry) => entry.request.anchor.y - nameCentre);
  const heights = measured.map((entry) => entry.height);
  const tops = spreadColumn(wanted, heights, column.top, column.bottom);
  return measured.map((entry, i) => {
    const x = column.side === "left" ? column.edge - entry.width : column.edge;
    const box = { x, y: tops[i]!, w: entry.width, h: entry.height };
    const callout: Callout = { request: entry.request, nameLines: entry.nameLines, noteLines: entry.noteLines, box };
    if (entry.request.badge === undefined) {
      const startX = column.side === "left" ? column.edge + LEADER_GAP : column.edge - LEADER_GAP;
      callout.leader = leaderLine({ x: startX, y: box.y + nameCentre }, entry.request.anchor);
    }
    return callout;
  });
}

/** The pairs of labels whose leaders cross, for telling whoever wrote the spec what the layout could not untangle. */
export function crossingLeaders(callouts: readonly Callout[]): [Callout, Callout][] {
  const pairs: [Callout, Callout][] = [];
  for (let i = 0; i < callouts.length; i++) {
    for (let j = i + 1; j < callouts.length; j++) {
      const first = callouts[i]!.leader;
      const second = callouts[j]!.leader;
      if (first && second && leadersCross(first, second)) pairs.push([callouts[i]!, callouts[j]!]);
    }
  }
  return pairs;
}

function countCrossings(callouts: readonly Callout[]): number {
  let crossings = 0;
  for (let i = 0; i < callouts.length; i++) {
    for (let j = i + 1; j < callouts.length; j++) {
      const first = callouts[i]!.leader;
      const second = callouts[j]!.leader;
      if (first && second && leadersCross(first, second)) crossings++;
    }
  }
  return crossings;
}

/** The height a column needs for these labels with nothing overlapping. */
export function columnHeight(requests: readonly CalloutRequest[], columnWidth: number, style: TextStyle): number {
  let total = 0;
  for (const request of requests) total += measure(request, columnWidth, style).height + LABEL_GAP;
  return Math.max(0, total - LABEL_GAP);
}

/** The most labels of one column whose leaders are untangled by swapping neighbours. */
const UNTANGLED_UP_TO = 48;

/**
 * The labels of one column, placed. They start in the order of what they point at, top to bottom; then, a bounded
 * number of times, two neighbours whose leaders cross are swapped if that leaves fewer crossings.
 */
export function layoutColumn(requests: readonly CalloutRequest[], column: Column, style: TextStyle): Callout[] {
  let order = requests.map((request) => measure(request, column.width, style));
  order.sort((a, b) => a.request.anchor.y - b.request.anchor.y || a.request.anchor.x - b.request.anchor.x);
  let placed = placeColumn(order, column, style);
  // Untangling tries every pair of neighbours against every pair of leaders: past this many labels a column is
  // left in the order of what its labels point at, which is the order that crosses least to begin with.
  if (order.length > UNTANGLED_UP_TO) return placed;
  let crossings = countCrossings(placed);
  for (let pass = 0; pass < 3 && crossings > 0; pass++) {
    for (let i = 0; i + 1 < order.length && crossings > 0; i++) {
      const swapped = [...order];
      swapped[i] = order[i + 1]!;
      swapped[i + 1] = order[i]!;
      const attempt = placeColumn(swapped, column, style);
      const attemptCrossings = countCrossings(attempt);
      if (attemptCrossings < crossings) {
        order = swapped;
        placed = attempt;
        crossings = attemptCrossings;
      }
    }
  }
  return placed;
}
