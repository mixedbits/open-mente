import { sketchBlocks } from "../draw/sketch.ts";
import { escapeControlCharsInStrings, extractJson } from "../planner/draft.ts";

/**
 * The end of a research tutor's reply (SK9): what comes after its sentences — the goals, artworks and vectors in its
 * JSON, and the sketch, a fenced block after the JSON (SK2). Read so that one part that can't be read costs only that
 * part: a sketch that isn't where it was asked to be is still found, and JSON that doesn't parse whole is read a field
 * at a time.
 */

/** How long a sketch may be, in characters. */
export const SKETCH_CHARS = 8000;

/**
 * Kept in place of a sketch the reply had but that couldn't be read. It draws nothing, so the app shows its short line
 * that the picture couldn't be drawn, as for any sketch with nothing to draw, rather than a reply that promises one.
 */
export const LOST_SKETCH = "# The tutor's sketch couldn't be read.";

/** The fields read from the end of a reply. Each is as the model wrote it except the sketch; the caller checks them. */
export interface ReplyEnd {
  goals: unknown;
  artworks: unknown;
  drawing: unknown;
  /** The sketch's lines, or null: none, or none that could be read. */
  sketch: string | null;
  /** Why a sketch the reply has a sign of couldn't be read, for the log; null otherwise. Never holds the reply's text. */
  sketchProblem: string | null;
  /** True when the JSON didn't parse whole, so its fields were read one at a time. */
  readByField: boolean;
}

const FIELDS = ["goals", "artworks", "drawing", "sketch"] as const;

/** A sketch fence that opens on a line of its own. */
const SKETCH_FENCE = /```sketch[ \t]*\n/gi;

/** The text with its sketch blocks taken out, and one left open at the end (cut off) too. */
function withoutSketchBlocks(text: string): string {
  const closed = text.replace(/```sketch[ \t]*\n[\s\S]*?```/gi, "");
  return closed.replace(/```sketch[ \t]*\n[\s\S]*$/i, "");
}

/** A sketch's lines without the fence a model may still put around them ("```sketch" first, "```" last). */
function unfenced(lines: string): string {
  const opened = lines.replace(/^```sketch[ \t]*\n/i, "");
  const closed = opened.replace(/\n?```$/, "");
  return closed.trim();
}

/** A sketch read from a field or a block, or why it couldn't be. */
type SketchRead = { sketch: string | null; problem: string | null };

const NO_SKETCH: SketchRead = { sketch: null, problem: null };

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
 * One field's value, read on its own from JSON that doesn't parse whole. Undefined when it isn't there or can't be
 * read. A string must be followed by the end of its field: one ended early by a quote left unescaped is not read.
 */
export function fieldValue(text: string, name: string): unknown {
  const key = new RegExp(`(?<!\\\\)"${name}"\\s*:\\s*`).exec(text);
  if (!key) return undefined;
  const at = key.index + key[0].length;
  const end = valueEnd(text, at);
  if (end < 0) return undefined;
  const raw = text.slice(at, end).trim();
  const after = text.slice(end).trimStart()[0];
  if (raw.startsWith('"') && after !== "," && after !== "}") return undefined;
  try {
    return JSON.parse(escapeControlCharsInStrings(raw));
  } catch {
    return undefined;
  }
}

/** The JSON's fields: from the whole object, or one at a time when it doesn't parse whole. */
function jsonFields(text: string): { fields: Record<string, unknown>; readByField: boolean } {
  try {
    const whole = extractJson(text);
    return { fields: whole as Record<string, unknown>, readByField: false };
  } catch {
    const fields: Record<string, unknown> = {};
    for (const name of FIELDS) fields[name] = fieldValue(text, name);
    return { fields, readByField: true };
  }
}

/** Why the sketch couldn't be read when none was, from the signs of one in the reply; null when there is no sign. */
function lostSketchProblem(text: string, blocks: string[], field: SketchRead, readByField: boolean): string | null {
  if (field.problem) return field.problem;
  const opened = text.match(SKETCH_FENCE)?.length ?? 0;
  if (opened > blocks.length) return "a sketch block was left open (the reply may have been cut off)";
  if (readByField && /(?<!\\)"sketch"\s*:/.test(text)) return '"sketch" is in JSON that doesn\'t parse';
  return null;
}

/**
 * The end of a reply as the model wrote it. The sketch is taken from the first fenced block that has lines, or else
 * the "sketch" field (a string, or a list of lines).
 */
export function readReplyEnd(text: string): ReplyEnd {
  const blocks = sketchBlocks(text);
  const { fields, readByField } = jsonFields(withoutSketchBlocks(text));
  const field = sketchOfField(fields.sketch);
  const fromBlock = blocks.map(sketchOfText).find((b) => b.sketch || b.problem) ?? NO_SKETCH;
  const sketch = fromBlock.sketch ?? field.sketch;
  const sketchProblem = sketch ? null : (fromBlock.problem ?? lostSketchProblem(text, blocks, field, readByField));
  return { goals: fields.goals, artworks: fields.artworks, drawing: fields.drawing, sketch, sketchProblem, readByField };
}

/** Words a reply uses for a picture it says it drew. */
const PICTURE_WORDS = /\b(?:sketch|diagram|drawing|picture|illustration)\b/i;

/** Whether a reply's sentences speak of a picture. */
export function mentionsPicture(sentences: readonly { text: string }[]): boolean {
  return sentences.some((s) => PICTURE_WORDS.test(s.text));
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
