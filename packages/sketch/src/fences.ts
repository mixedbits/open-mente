/**
 * Where a text's fenced blocks are (FE4): one reading of a text's fences, display math and prose, shared by the page
 * (the web app's `MathText`) and the gateway (the worksheet, the phone, the Sketchbook, a lesson change's checks), so
 * a block is a picture in all of them or in none.
 *
 * - A fence opens with "```" and closes at the next "```". A `figure` fence, whose quoted values can't hold a raw line break
 *   inside a string, closes first at a fence on a line of its own, so a "```" in a label doesn't cut it; when the
 *   first line starting with "```" after it isn't a closing fence, it closes at the next "```" like any other.
 * - A fence that never closes isn't a block: its text is prose.
 * - `$$…$$` is display math: a fence inside it isn't one, and a "$$" inside a fence is the fence's.
 * - The language is read in any case, and a line ending "\r\n" is read as "\n".
 *
 * It reads in one pass: every search starts where the last one ended, or reuses a search made before.
 */

/** A piece of a text: prose, display math (`$$…$$`, as written), or a fenced block. */
export type TextPart =
  | { kind: "text"; text: string }
  | { kind: "math"; text: string }
  | {
      kind: "fence";
      /** The whole block, as written (after "\r\n" is read as "\n"). */
      text: string;
      /** The language named after the opening "```", in lower case ("" for none). */
      lang: string;
      /** Whether the language stands alone on the opening line: "```sketch\n", as a picture's fence must. */
      line: boolean;
      /** What it holds: after the opening line (or the language, when there is no line break), up to the closing fence. */
      body: string;
      /** Where its opening "```" is in the text (after "\r\n" is read as "\n"). */
      at: number;
    };

const FENCE = "```";

/** The text with every "\r\n" (and a lone "\r") read as "\n". */
export function plainLines(text: string): string {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}

/** A search for the next place a needle is, from a point that only moves forward: each is searched for once. */
function finder(text: string, needle: string): (from: number) => number {
  // -2: not searched yet; -1: there is none further on.
  let found = -2;
  return (from: number) => {
    if (found === -1) return -1;
    if (found >= from) return found;
    found = text.indexOf(needle, from);
    return found;
  };
}

/** The pieces of a text, in order. */
export function textParts(written: string): TextPart[] {
  const text = plainLines(written);
  const parts: TextPart[] = [];
  const nextFence = finder(text, FENCE);
  const nextMath = finder(text, "$$");
  const nextLineFence = finder(text, `\n${FENCE}`);
  let prose = 0;
  let at = 0;
  const flushProse = (end: number) => {
    if (end > prose) parts.push({ kind: "text", text: text.slice(prose, end) });
  };
  while (at < text.length) {
    const fence = nextFence(at);
    const math = nextMath(at);
    if (fence < 0 && math < 0) break;
    if (math >= 0 && (fence < 0 || math < fence)) {
      // Display math: "$$", at least one character, "$$".
      const close = math + 2 < text.length ? text.indexOf("$$", math + 3) : -1;
      if (close < 0) {
        at = math + 2;
        continue;
      }
      flushProse(math);
      parts.push({ kind: "math", text: text.slice(math, close + 2) });
      prose = at = close + 2;
      continue;
    }
    const opened = /^```([A-Za-z0-9_+-]*)([ \t]*\n)?/.exec(text.slice(fence, fence + 64)) ?? ["```", "", undefined];
    const lang = (opened[1] ?? "").toLowerCase();
    const line = opened[2] !== undefined;
    const bodyStart = fence + opened[0].length;
    const close = closingFence(text, fence + FENCE.length, bodyStart, lang === "figure" && line, nextFence, nextLineFence);
    if (close === null) {
      // Never closed: prose. (Only the text's last opening fence can be left open.)
      at = fence + FENCE.length;
      continue;
    }
    flushProse(fence);
    const end = close.end;
    parts.push({ kind: "fence", text: text.slice(fence, end), lang, line, body: text.slice(Math.min(bodyStart, close.start), close.start), at: fence });
    prose = at = end;
  }
  flushProse(text.length);
  return parts;
}

/**
 * Where a fence's closing "```" is: `start` (where what it holds ends) and `end` (just past it); null when it never
 * closes (null). A figure's closes first at a fence on a line of its own.
 */
function closingFence(
  text: string,
  afterOpen: number,
  bodyStart: number,
  figure: boolean,
  nextFence: (from: number) => number,
  nextLineFence: (from: number) => number,
): { start: number; end: number } | null {
  if (figure) {
    const lineFence = nextLineFence(bodyStart - 1);
    if (lineFence >= bodyStart - 1) {
      const after = lineFence + 1 + FENCE.length;
      const rest = /^[ \t]*(?:\n|$)/.exec(text.slice(after, after + 64));
      if (rest) return { start: Math.max(lineFence, bodyStart), end: after };
    }
  }
  const close = nextFence(afterOpen);
  if (close < 0) return null;
  // What it holds ends before the closing fence, and before the line break that puts the fence on a line of its own.
  const start = close > bodyStart && text[close - 1] === "\n" ? close - 1 : close;
  return { start, end: close + FENCE.length };
}

/** The blocks of a language whose fence stands on a line of its own ("```figure\n"), as a picture's must: what each holds and where. */
export function fencedBlocks(text: string, lang: string): { body: string; at: number }[] {
  const wanted = lang.toLowerCase();
  const blocks: { body: string; at: number }[] = [];
  for (const part of textParts(text)) {
    if (part.kind === "fence" && part.line && part.lang === wanted) blocks.push({ body: part.body, at: part.at });
  }
  return blocks;
}

/** The text without the blocks of a language, nor one of that language left open at its end (a reply cut off). */
export function withoutFencedBlocks(text: string, lang: string): string {
  const wanted = lang.toLowerCase();
  const kept = textParts(text)
    .filter((part) => !(part.kind === "fence" && part.line && part.lang === wanted))
    .map((part) => part.text)
    .join("");
  const open = new RegExp("```" + wanted + "[ \\t]*\\n[\\s\\S]*$", "i").exec(kept);
  return open ? kept.slice(0, open.index) : kept;
}
