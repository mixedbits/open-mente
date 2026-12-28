import { FIGURE_CHARS, figureBlocks, hasFigureFence, withoutFigureBlocks } from "../draw/figure.ts";
import { sketchBlocks } from "../draw/sketch.ts";
import { withoutFencedBlocks } from "@openmente/sketch/fences";
import { escapeControlCharsInStrings, extractJson } from "../planner/draft.ts";

/**
 * The end of a tutor's JSON reply (SK9): what comes after a research tutor's sentences — the goals, artworks and
 * vectors in its JSON — and the sketch, a fenced block after the JSON (SK2). Read so that one part that can't be read
 * costs only that part: a sketch that isn't where it was asked to be is still found, and JSON that doesn't parse whole
 * is read a field at a time.
 */

/** How long a sketch may be, in characters. */
export const SKETCH_CHARS = 8000;

/** A sketch read from a field or a block, or why it couldn't be. */
type SketchRead = { sketch: string | null; problem: string | null };

const NO_SKETCH: SketchRead = { sketch: null, problem: null };

/** The fields read from the end of a reply. Each is as the model wrote it except the sketches; the caller checks them. */
export interface ReplyEnd {
  goals: unknown;
  artworks: unknown;
  drawing: unknown;
  /** A change to the copy the learner asked for, in their words (RT6). */
  change: unknown;
  /** The tutor decided the learner asked for a new research document (RT10b). */
  document: unknown;
  /** The "sketch" field's lines, or null. */
  fieldSketch: string | null;
  /** The lines of the first sketch block outside the JSON, or null. */
  blockSketch: string | null;
  /**
   * Why a sketch the reply has a structural sign of couldn't be read, for the log; null when there is no such sign.
   * Never holds the reply's text. Only meaningful when no sketch was found anywhere.
   */
  sketchProblem: string | null;
  /** A figure's spec (FE4): from a "figure" field (text, or the spec itself), else the first figure block outside the JSON; or null. */
  figure: string | null;
  /** True when the JSON didn't parse whole, so its fields were read one at a time. */
  readByField: boolean;
}

const FIELDS = ["goals", "artworks", "drawing", "change", "document", "sketch", "figure"] as const;

/** A sketch fence that opens on a line of its own. */
const SKETCH_FENCE = /```sketch[ \t]*\n/gi;

/** The text with its sketch blocks taken out, and one left open at the end (cut off) too. */
function withoutSketchBlocks(text: string): string {
  return withoutFencedBlocks(text, "sketch");
}

/** A sketch's lines without the fence a model may still put around them ("```sketch" first, "```" last). */
function unfenced(lines: string): string {
  const opened = lines.replace(/^```sketch[ \t]*\n/i, "");
  const closed = opened.replace(/\n?```$/, "");
  return closed.trim();
}

/** A sketch's lines as written, kept if they fit. */
function sketchOfText(text: string): SketchRead {
  const lines = unfenced(text);
  if (!lines) return NO_SKETCH;
  if (lines.length > SKETCH_CHARS) return { sketch: null, problem: `the sketch is ${lines.length} characters, over ${SKETCH_CHARS}` };
  return { sketch: lines, problem: null };
}

/** The "sketch" field: a string, or a list of lines. */
function sketchOfField(value: unknown): SketchRead {
  if (value == null) return NO_SKETCH;
  if (typeof value === "string") return sketchOfText(value);
  if (Array.isArray(value) && value.every((line) => typeof line === "string")) return sketchOfText(value.join("\n"));
  if (Array.isArray(value)) return { sketch: null, problem: '"sketch" is a list that isn\'t all text' };
  return { sketch: null, problem: `"sketch" is neither text nor a list of lines (${typeof value})` };
}

/** A figure's spec without the fence a model may still put around it; null when empty or over the limit (FE4). */
function figureOfText(text: string): string | null {
  const spec = text.replace(/^\s*```figure[ \t]*\n/i, "").replace(/\n?```\s*$/, "").trim();
  if (!spec || spec.length > FIGURE_CHARS) return null;
  return spec;
}

/** The "figure" field: the spec as text, or as the JSON value itself (written back as text for the engine to read). */
function figureOfField(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return figureOfText(value);
  if (typeof value === "object") return figureOfText(JSON.stringify(value));
  return null;
}

/** The first figure block in a text that has a spec within the limit, or null. */
function figureOfBlocks(text: string): string | null {
  if (!hasFigureFence(text)) return null;
  for (const block of figureBlocks(text)) {
    const spec = figureOfText(block);
    if (spec) return spec;
  }
  return null;
}

/** Where the JSON value that starts at `at` ends (just past it), or -1 when it doesn't end in the text. */
function valueEnd(text: string, at: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = at; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') {
        inString = false;
        if (depth === 0) return i + 1;
      }
    } else if (ch === '"') inString = true;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return i + 1;
      if (depth < 0) return i;
    } else if (ch === "," && depth === 0) return i;
  }
  return -1;
}

/**
 * Where the reply's JSON object is: from its opening brace (the first that starts an object with a key, after a
 * ```json fence when there is one) to just past its closing brace, or to the end of the text when it doesn't close
 * (cut off). Null when there is none.
 */
export function jsonSpan(text: string): { start: number; end: number } | null {
  const fence = /```json[ \t]*\n/i.exec(text);
  const from = fence ? fence.index + fence[0].length : 0;
  const open = /\{\s*"/.exec(text.slice(from));
  if (!open) return null;
  const start = from + open.index;
  const end = valueEnd(text, start);
  return { start, end: end < 0 ? text.length : end };
}

/** The text outside the reply's JSON object: where its sketch block is written. */
export function outsideJson(text: string): string {
  const span = jsonSpan(text);
  if (!span) return text;
  return text.slice(0, span.start) + "\n" + text.slice(span.end);
}

/**
 * The keys of a JSON object's top level, each with where its value starts: found by walking the text, so a key
 * written inside a string (a sentence's text) or a nested object (a goal) isn't one. The last of a repeated key wins.
 */
function topLevelKeys(json: string): Map<string, number> {
  const keys = new Map<string, number>();
  let depth = 0;
  let inString = false;
  let escaped = false;
  let stringStart = -1;
  for (let i = 0; i < json.length; i++) {
    const ch = json[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') {
        inString = false;
        const colon = /^\s*:\s*/.exec(json.slice(i + 1));
        if (depth === 1 && colon) keys.set(json.slice(stringStart + 1, i), i + 1 + colon[0].length);
      }
    } else if (ch === '"') {
      inString = true;
      stringStart = i;
    } else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
  }
  return keys;
}

/**
 * One top-level field's value, read on its own from JSON that doesn't parse whole. Undefined when it isn't there or
 * can't be read. A string must be followed by the end of its field: one ended early by a quote left unescaped is not
 * read.
 */
export function fieldValue(json: string, name: string): unknown {
  const at = topLevelKeys(json).get(name);
  if (at === undefined) return undefined;
  const end = valueEnd(json, at);
  if (end < 0) return undefined;
  const raw = json.slice(at, end).trim();
  const after = json.slice(end).trimStart()[0];
  if (raw.startsWith('"') && after !== "," && after !== "}") return undefined;
  try {
    return JSON.parse(escapeControlCharsInStrings(raw));
  } catch {
    return undefined;
  }
}

/** The JSON's fields: from the whole object, or one at a time when it doesn't parse whole. */
function jsonFields(json: string): { fields: Record<string, unknown>; readByField: boolean } {
  try {
    const whole = extractJson(json);
    return { fields: whole as Record<string, unknown>, readByField: false };
  } catch {
    const fields: Record<string, unknown> = {};
    for (const name of FIELDS) fields[name] = fieldValue(json, name);
    return { fields, readByField: true };
  }
}

/** The first sketch block in a text, or why one couldn't be read (left open, too long). */
function sketchOfBlocks(text: string): SketchRead {
  const blocks = sketchBlocks(text);
  const found = blocks.map(sketchOfText).find((b) => b.sketch || b.problem);
  if (found) return found;
  const opened = text.match(SKETCH_FENCE)?.length ?? 0;
  if (opened > blocks.length) return { sketch: null, problem: "a sketch block was left open (the reply may have been cut off)" };
  return NO_SKETCH;
}

/**
 * The end of a reply as the model wrote it. The JSON is read from its object; sketch blocks only from the text around
 * it, so a fence written inside one of its strings is read as that string, unescaped.
 */
export function readReplyEnd(text: string): ReplyEnd {
  const span = jsonSpan(text);
  const json = span ? text.slice(span.start, span.end) : "";
  const { fields, readByField } = jsonFields(json);
  const field = sketchOfField(fields.sketch);
  const block = sketchOfBlocks(outsideJson(text));
  let sketchProblem = field.problem ?? block.problem;
  if (!sketchProblem && readByField && topLevelKeys(json).has("sketch")) sketchProblem = '"sketch" is in JSON that doesn\'t parse';
  const figure = figureOfField(fields.figure) ?? figureOfBlocks(outsideJson(text));
  return { goals: fields.goals, artworks: fields.artworks, drawing: fields.drawing, change: fields.change, document: fields.document, fieldSketch: field.sketch, blockSketch: block.sketch, sketchProblem, figure, readByField };
}

/** The sketch block written after (or before) a reply's JSON, its lines, or null: for a tutor whose JSON has no sketch field. */
export function sketchAfterJson(text: string): string | null {
  return sketchOfBlocks(outsideJson(text)).sketch;
}

/** The figure block written after (or before) a reply's JSON, its spec, or null (FE4): for a tutor whose JSON has no figure field. */
export function figureAfterJson(text: string): string | null {
  return figureOfBlocks(outsideJson(text));
}

/**
 * A figure block written inside a sentence (FE4), as for a sketch: its spec, and the sentence without it. Null when the
 * sentence has none.
 */
export function figureInSentence(text: string): { figure: string; rest: string } | null {
  if (!hasFigureFence(text)) return null;
  const [first] = figureBlocks(text);
  const figure = first === undefined ? null : figureOfText(first);
  if (!figure) return null;
  return { figure, rest: withoutFigureBlocks(text).replace(/\s+/g, " ").trim() };
}

/**
 * A sketch block written inside a sentence (where the JSON was asked for, the model still put the block in a
 * sentence's text): its lines, and the sentence without it. Null when the sentence has none.
 */
export function sketchInSentence(text: string): { sketch: string; rest: string } | null {
  const [first] = sketchBlocks(text);
  if (first === undefined) return null;
  const { sketch } = sketchOfText(first);
  if (!sketch) return null;
  return { sketch, rest: withoutSketchBlocks(text).replace(/\s+/g, " ").trim() };
}
