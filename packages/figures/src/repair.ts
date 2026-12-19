/**
 * Reading JSON a model wrote. Most of it parses as it is. When it does not, the commonest slips are mended as text
 * and the result is parsed again by `JSON.parse` like any other: nothing here is evaluated or run, and the mended
 * text passes the same validation afterwards. What is mended:
 *
 * - prose or a fenced block around the JSON: the object inside is taken;
 * - a comma before a closing bracket;
 * - a `"key": value` pair written inside an array (`"ellipse":[40,30,6,3,"rot":30]`): it is moved out to the object
 *   the array belongs to, where the pair was meant to be.
 *
 * Each step is one pass over the text with a bounded depth, so the work is linear in the input whatever it holds.
 */

export interface ReadJson {
  ok: true;
  value: unknown;
  /** What was mended, in words for whoever wrote the text; empty when it parsed as written. */
  repairs: string[];
}

export interface BadJson {
  ok: false;
  /** Where and why the text stops being JSON, on one line. */
  message: string;
}

/** Containers nested deeper than this are not mended: no spec nests a tenth as deep. */
const MAX_DEPTH = 64;
/** Fenced blocks looked at for one that holds an object. */
const MAX_FENCES = 8;
/** Characters of the text shown each side of the place an error names. */
const EXCERPT = 28;

function tryParse(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

function isSpace(ch: string): boolean {
  return ch === " " || ch === "\n" || ch === "\t" || ch === "\r";
}

function skipSpace(text: string, from: number): number {
  let at = from;
  while (at < text.length && isSpace(text[at]!)) at += 1;
  return at;
}

/** The index just past the string that opens at `from`, or -1 when it never closes. */
function endOfString(text: string, from: number): number {
  for (let at = from + 1; at < text.length; at++) {
    const ch = text[at];
    if (ch === "\\") at += 1;
    else if (ch === '"') return at + 1;
    // A raw line break is not allowed inside a JSON string: the quote was never closed.
    else if (ch === "\n") return -1;
  }
  return -1;
}

/** The body of the first fenced block that holds an object, or nothing. */
function insideFence(text: string): string | undefined {
  let from = 0;
  for (let k = 0; k < MAX_FENCES; k++) {
    const open = text.indexOf("```", from);
    if (open < 0) return undefined;
    const lineEnd = text.indexOf("\n", open);
    if (lineEnd < 0) return undefined;
    const close = text.indexOf("```", lineEnd);
    const body = close < 0 ? text.slice(lineEnd + 1) : text.slice(lineEnd + 1, close);
    if (body.trimStart().startsWith("{")) return body.trim();
    if (close < 0) return undefined;
    from = close + 3;
  }
  return undefined;
}

/** The JSON object inside text that has something else around it: a fenced block's body, or first `{` to last `}`. */
function unwrap(text: string): string | undefined {
  const fenced = insideFence(text);
  if (fenced !== undefined) return fenced;
  const open = text.indexOf("{");
  const close = text.lastIndexOf("}");
  if (open < 0 || close <= open) return undefined;
  if (open === 0 && close === text.length - 1) return undefined;
  return text.slice(open, close + 1);
}

interface Frame {
  array: boolean;
  /** Members written out so far. */
  count: number;
  /** A comma was read and is written only if another member follows. */
  comma: boolean;
  /** In an object: the next value belongs to the key just written. */
  afterKey: boolean;
  /** Pairs found inside this array, waiting to be written after it in the object that holds it. */
  lifted: string[];
}

interface Mended {
  text: string;
  lifted: number;
  commas: number;
}

/** The index just past the value that starts at `from`: a string, a bracketed value (nested within bounds), or a word. */
function endOfValue(text: string, from: number): number {
  const first = text[from];
  if (first === '"') return endOfString(text, from);
  if (first === "{" || first === "[") {
    let depth = 0;
    for (let at = from; at < text.length; at++) {
      const ch = text[at];
      if (ch === '"') {
        const end = endOfString(text, at);
        if (end < 0) return -1;
        at = end - 1;
      } else if (ch === "{" || ch === "[") {
        depth += 1;
        if (depth > MAX_DEPTH) return -1;
      } else if (ch === "}" || ch === "]") {
        depth -= 1;
        if (depth === 0) return at + 1;
      }
    }
    return -1;
  }
  let at = from;
  while (at < text.length && !isSpace(text[at]!) && !",]}".includes(text[at]!)) at += 1;
  if (at === from) return -1;
  return at;
}

/**
 * Copies `text` out with its trailing commas dropped and the pairs inside arrays moved out. Returns nothing when the
 * text is not shaped enough like JSON to tell (an open string, brackets nested too deep, a pair in a bare array).
 */
function mendStructure(text: string): Mended | undefined {
  const out: string[] = [];
  const stack: Frame[] = [];
  let lifted = 0;
  let commas = 0;
  // Writes the comma a new member needs before it, and counts the member.
  const startMember = (frame: Frame | undefined): void => {
    if (frame === undefined) return;
    if (!frame.array && frame.afterKey) {
      frame.afterKey = false;
      return;
    }
    if (frame.comma && frame.count > 0) out.push(",");
    frame.comma = false;
    frame.count += 1;
  };
  let at = 0;
  while (at < text.length) {
    const ch = text[at]!;
    const frame = stack[stack.length - 1];
    if (isSpace(ch)) {
      out.push(ch);
      at += 1;
    } else if (ch === '"') {
      const end = endOfString(text, at);
      if (end < 0) return undefined;
      const colon = skipSpace(text, end);
      if (frame !== undefined && frame.array && text[colon] === ":") {
        // A pair inside an array: it is kept for the object the array belongs to.
        const valueStart = skipSpace(text, colon + 1);
        const valueEnd = endOfValue(text, valueStart);
        if (valueEnd < 0) return undefined;
        frame.lifted.push(`${text.slice(at, end)}:${text.slice(valueStart, valueEnd)}`);
        lifted += 1;
        at = valueEnd;
        continue;
      }
      startMember(frame);
      out.push(text.slice(at, end));
      at = end;
    } else if (ch === "{" || ch === "[") {
      if (stack.length >= MAX_DEPTH) return undefined;
      startMember(frame);
      stack.push({ array: ch === "[", count: 0, comma: false, afterKey: false, lifted: [] });
      out.push(ch);
      at += 1;
    } else if (ch === "}" || ch === "]") {
      if (frame === undefined) return undefined;
      // A comma still waiting here had nothing after it, unless what followed was moved out.
      if (frame.comma && frame.lifted.length === 0) commas += 1;
      stack.pop();
      out.push(ch);
      at += 1;
      const parent = stack[stack.length - 1];
      if (frame.lifted.length > 0) {
        if (parent === undefined) return undefined;
        if (parent.array) parent.lifted.push(...frame.lifted);
        else for (const pair of frame.lifted) out.push(",", pair);
      }
    } else if (ch === ",") {
      if (frame !== undefined) frame.comma = true;
      at += 1;
    } else if (ch === ":") {
      if (frame !== undefined) frame.afterKey = true;
      out.push(ch);
      at += 1;
    } else {
      // A number or a word: copied as it is, for the parser to judge.
      const end = endOfValue(text, at);
      if (end < 0) return undefined;
      startMember(frame);
      out.push(text.slice(at, end));
      at = end;
    }
  }
  if (lifted === 0 && commas === 0) return undefined;
  return { text: out.join(""), lifted, commas };
}

function describe(mended: Mended): string[] {
  const repairs: string[] = [];
  if (mended.lifted > 0) {
    repairs.push(`${mended.lifted} "key": value pair(s) were written inside an array and were moved out beside it; an array holds numbers only`);
  }
  if (mended.commas > 0) repairs.push(`${mended.commas} comma(s) before a closing bracket were dropped`);
  return repairs;
}

interface Fault {
  at: number;
  expected: string;
}

/** What was still to come when the text ran out, for each thing the reader could be waiting for. */
const EXPECTED_AT_END = {
  value: "a value",
  firstValue: 'a value or "]"',
  key: 'a "key" in double quotes',
  firstKey: 'a "key" in double quotes',
  colon: '":"',
  next: 'a closing "]" or "}"',
  end: "nothing more",
} as const;

const LITERALS = ["true", "false", "null"] as const;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** The end of the plain value (not a bracket) that starts at `from`, or -1 when there is none. */
function endOfScalar(text: string, from: number): number {
  if (text[from] === '"') return endOfString(text, from);
  for (const word of LITERALS) {
    if (text.startsWith(word, from)) return from + word.length;
  }
  NUMBER.lastIndex = from;
  const match = NUMBER.exec(text);
  if (match === null || match[0] === "") return -1;
  return from + match[0].length;
}

/**
 * Where `text` first stops being JSON and what was expected there. The parser's own message differs from one
 * runtime to the next and may give no place at all, so the place is found here, in one pass.
 */
function findFault(text: string): Fault {
  if (text.trim() === "") return { at: 0, expected: "a JSON object" };
  // What may come next: a value, a key (or the object's end), a colon, or a comma (or the container's end).
  let want: "value" | "key" | "firstKey" | "firstValue" | "colon" | "next" | "end" = "value";
  const stack: boolean[] = [];
  let at = skipSpace(text, 0);
  while (at < text.length) {
    const ch = text[at]!;
    const inArray = stack[stack.length - 1] === true;
    if (want === "end") return { at, expected: "the end of the JSON" };
    if (want === "colon") {
      if (ch !== ":") return { at, expected: '":"' };
      want = "value";
      at += 1;
    } else if (want === "next") {
      const close = inArray ? "]" : "}";
      if (ch === ",") {
        want = inArray ? "value" : "key";
        at += 1;
      } else if (ch === close) {
        stack.pop();
        want = stack.length === 0 ? "end" : "next";
        at += 1;
      } else {
        return { at, expected: `"," or "${close}"` };
      }
    } else if (want === "key" || want === "firstKey") {
      if (ch === "}" && want === "firstKey") {
        stack.pop();
        want = stack.length === 0 ? "end" : "next";
        at += 1;
        at = skipSpace(text, at);
        continue;
      }
      const end = ch === '"' ? endOfString(text, at) : -1;
      if (end < 0) return { at, expected: 'a "key" in double quotes' };
      want = "colon";
      at = end;
    } else if (ch === "]" && want === "firstValue") {
      stack.pop();
      want = stack.length === 0 ? "end" : "next";
      at += 1;
    } else if (ch === "{" || ch === "[") {
      if (stack.length >= MAX_DEPTH * 4) return { at, expected: "less nesting" };
      stack.push(ch === "[");
      want = ch === "[" ? "firstValue" : "firstKey";
      at += 1;
    } else {
      const end = endOfScalar(text, at);
      if (end < 0) return { at, expected: EXPECTED_AT_END[want] };
      want = stack.length === 0 ? "end" : "next";
      at = end;
    }
    at = skipSpace(text, at);
  }
  return { at: text.length, expected: EXPECTED_AT_END[want] };
}

/** A stretch of the text as it is shown inside a message: on one line, with nothing a message could not carry. */
function plain(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ");
}

function faultMessage(text: string, fault: Fault): string {
  let line = 1;
  let lineStart = 0;
  for (let at = text.indexOf("\n"); at >= 0 && at < fault.at; at = text.indexOf("\n", at + 1)) {
    line += 1;
    lineStart = at + 1;
  }
  const before = plain(text.slice(Math.max(0, fault.at - EXCERPT), fault.at));
  const after = plain(text.slice(fault.at, fault.at + EXCERPT));
  const found = after === "" ? "the text ends" : `found «${after}»`;
  const lead = before === "" ? "" : ` after «${before}»`;
  return `is not valid JSON at line ${line} column ${fault.at - lineStart + 1}: expected ${fault.expected}${lead} but ${found}`;
}

/** Parses `text` as JSON, mending the commonest slips first when it does not parse as written. */
export function readJson(text: string): ReadJson | BadJson {
  const direct = tryParse(text);
  if (direct !== undefined) return { ok: true, value: direct.value, repairs: [] };

  const repairs: string[] = [];
  let source = text.trim();
  const unwrapped = unwrap(source);
  if (unwrapped !== undefined) {
    source = unwrapped;
    repairs.push("the JSON was taken from inside the text around it; send the JSON object alone");
    const parsed = tryParse(source);
    if (parsed !== undefined) return { ok: true, value: parsed.value, repairs };
  }
  const mended = mendStructure(source);
  if (mended !== undefined) {
    const parsed = tryParse(mended.text);
    if (parsed !== undefined) return { ok: true, value: parsed.value, repairs: [...repairs, ...describe(mended)] };
  }
  return { ok: false, message: faultMessage(source, findFault(source)) };
}
