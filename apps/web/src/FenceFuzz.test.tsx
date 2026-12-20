import { renderFigure } from "figurefactory";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { figureBlocks } from "../../../packages/gateway/src/draw/figure.ts";
import { readMarkdown } from "../../../packages/gateway/src/worksheet/markdown.ts";
import { textToDoc } from "./api/notes.ts";
import { MathText } from "./MathText.tsx";

// FE4: the page, the gateway, the worksheet and notes find the same figures in any text: 6,000 random texts made of
// the pieces that tripped readers before (fences in any case, four backticks, tildes, display math, CRLF, a spec with
// a fence in it, specs the engine refuses).

const SPEC = '{"type":"flow","title":"a ``` b","nodes":[{"id":"a","label":"A"}]}';
const PLAIN = '{"type":"flow","nodes":[{"id":"a","label":"A"}]}';
const PIECES = ["```figure\n", "```FIGURE\n", "````figure\n", "```Figure \n", "```sketch\n", "```text\n", "```", "~~~", "$$", "$", "\n", "\r\n", " ", "\t", SPEC, PLAIN, "x", "<svg/>"];

/** A small seeded random number generator, so a failure can be found again. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("every reader agrees on random texts (FE4)", () => {
  it("finds the same figures, and draws the same ones, in 6,000 texts", () => {
    const next = random(483);
    const disagree: string[] = [];
    for (let n = 0; n < 6000; n++) {
      const text = Array.from({ length: 3 + Math.floor(next() * 12) }, () => PIECES[Math.floor(next() * PIECES.length)]!).join("");
      const found = figureBlocks(text);
      const drawable = found.filter((block) => renderFigure(block.trim()).ok).length;
      const page = (renderToStaticMarkup(<MathText text={text} />).match(/class="figure-(?:loading|block|failed)/g) ?? []).length;
      const sheet = readMarkdown(text).filter((b) => b.kind === "drawing").length;
      const notes = (textToDoc(text, renderFigure) as { content: { type: string }[] }).content.filter((c) => c.type === "image").length;
      if (page !== found.length || sheet !== drawable || notes !== drawable) disagree.push(JSON.stringify({ text, found: found.length, drawable, page, sheet, notes }));
    }
    expect(disagree.slice(0, 3)).toEqual([]);
  }, 120_000);
});
