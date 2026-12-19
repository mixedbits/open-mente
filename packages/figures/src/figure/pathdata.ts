/**
 * Reads the small subset of SVG path data a part's outline may be given in (M L H V C Q Z, absolute or relative)
 * into the engine's own segments. The text is never passed on: the renderer writes its own path from the numbers.
 */
import type { Pt } from "./geometry.ts";
import { LIMITS } from "./types.ts";
import type { PathSegment, Subpath } from "./types.ts";

export type PathResult = { ok: true; subpaths: Subpath[] } | { ok: false; error: string };

const TOKEN = /([MLHVCQZmlhvcqz])|(-?(?:\d+\.?\d*|\.\d+))|([\s,]+)/y;

const NUMBERS_PER_COMMAND: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, Z: 0 };

type Token = { command: string } | { value: number };

function tokenize(text: string): Token[] | string {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  let position = 0;
  while (position < text.length) {
    TOKEN.lastIndex = position;
    const match = TOKEN.exec(text);
    if (!match) return `unexpected character at ${position}`;
    position = TOKEN.lastIndex;
    if (match[1]) tokens.push({ command: match[1] });
    if (match[2]) tokens.push({ value: Number(match[2]) });
  }
  return tokens;
}

function inRange(point: Pt): boolean {
  const { coordMin, coordMax } = LIMITS;
  return point.x >= coordMin && point.x <= coordMax && point.y >= coordMin && point.y <= coordMax;
}

/** A quadratic curve written as the cubic that traces the same line. */
function quadraticToCubic(from: Pt, control: Pt, to: Pt): PathSegment {
  return {
    c1: { x: from.x + ((control.x - from.x) * 2) / 3, y: from.y + ((control.y - from.y) * 2) / 3 },
    c2: { x: to.x + ((control.x - to.x) * 2) / 3, y: to.y + ((control.y - to.y) * 2) / 3 },
    p: to,
  };
}

export function parsePathData(text: string): PathResult {
  if (text.length > LIMITS.pathChars) return { ok: false, error: `path data is longer than ${LIMITS.pathChars} characters` };
  const tokens = tokenize(text);
  if (typeof tokens === "string") return { ok: false, error: tokens };

  const subpaths: Subpath[] = [];
  let current: Subpath | undefined;
  let cursor: Pt = { x: 0, y: 0 };
  let segmentCount = 0;
  let index = 0;

  while (index < tokens.length) {
    const token = tokens[index]!;
    if (!("command" in token)) return { ok: false, error: "a number with no command before it" };
    index++;
    const letter = token.command;
    const upper = letter.toUpperCase();
    const relative = letter !== upper;
    const needed = NUMBERS_PER_COMMAND[upper]!;

    if (upper === "Z") {
      if (current) cursor = current.start;
      current = undefined;
      continue;
    }

    // A command letter may be followed by several sets of numbers, each one more of the same command.
    let sets = 0;
    while (index < tokens.length && "value" in tokens[index]!) {
      const values: number[] = [];
      for (let k = 0; k < needed; k++) {
        const next = tokens[index + k];
        if (!next || !("value" in next)) return { ok: false, error: `${letter} needs ${needed} numbers` };
        values.push(next.value);
      }
      index += needed;
      sets++;

      const base = relative ? cursor : { x: 0, y: 0 };
      const at = (k: number): Pt => ({ x: base.x + values[k]!, y: base.y + values[k + 1]! });
      let segment: PathSegment | undefined;
      let end: Pt;
      if (upper === "M" && sets === 1) {
        end = at(0);
        current = { start: end, segments: [] };
        subpaths.push(current);
      } else if (upper === "M" || upper === "L") {
        end = at(0);
        segment = { p: end };
      } else if (upper === "H") {
        end = { x: base.x + values[0]!, y: cursor.y };
        segment = { p: end };
      } else if (upper === "V") {
        end = { x: cursor.x, y: base.y + values[0]! };
        segment = { p: end };
      } else if (upper === "C") {
        end = at(4);
        segment = { c1: at(0), c2: at(2), p: end };
      } else {
        end = at(2);
        segment = quadraticToCubic(cursor, at(0), end);
      }

      if (segment) {
        if (!current) return { ok: false, error: "path data must start with M" };
        current.segments.push(segment);
        segmentCount++;
        if (segmentCount > LIMITS.pathSegments) return { ok: false, error: `more than ${LIMITS.pathSegments} path segments` };
        if (segment.c1 && !inRange(segment.c1)) return { ok: false, error: "a control point is out of range" };
        if (segment.c2 && !inRange(segment.c2)) return { ok: false, error: "a control point is out of range" };
      }
      if (!inRange(end)) return { ok: false, error: `a point is outside ${LIMITS.coordMin}..${LIMITS.coordMax}` };
      cursor = end;
    }
    if (sets === 0) return { ok: false, error: `${letter} needs ${needed} numbers` };
  }

  const drawn = subpaths.filter((subpath) => subpath.segments.length >= 2);
  if (drawn.length === 0) return { ok: false, error: "path data draws no closed outline" };
  if (drawn.length > 4) return { ok: false, error: "more than 4 outlines in one path" };
  return { ok: true, subpaths: drawn };
}
