import { describe, expect, it } from "vitest";
import { fencedBlocks, textParts, withoutFencedBlocks } from "./fences.ts";

// FE4: one reading of a text's fences for the page and the gateway.

const SPEC = '{"type":"flow","title":"A ``` in a title","nodes":[{"id":"a","label":"A"}]}';

describe("a text's fences (FE4)", () => {
  it("reads a figure fence in any case, and closes it at a fence on a line of its own", () => {
    for (const open of ["```figure", "```FIGURE", "```Figure"]) {
      expect(fencedBlocks(`Before.\n\n${open}\n${SPEC}\n\`\`\`\n\nAfter.`, "figure")).toEqual([{ body: SPEC, at: 9 }]);
    }
  });

  it("reads lines ending \\r\\n as \\n", () => {
    const text = `Before.\r\n\r\n\`\`\`figure\r\n${SPEC}\r\n\`\`\`\r\n\r\nAfter.`;
    expect(fencedBlocks(text, "figure").map((b) => b.body)).toEqual([SPEC]);
    expect(textParts(text).map((p) => p.kind)).toEqual(["text", "fence", "text"]);
  });

  it("ignores a figure fence inside another fenced block or inside $$…$$", () => {
    const inCode = "```text\nan example:\n```figure\n{}\n";
    expect(fencedBlocks(`${inCode}\`\`\`\n`, "figure")).toEqual([]);
    expect(fencedBlocks(`$$ x \`\`\`figure\n${SPEC}\n\`\`\` $$`, "figure")).toEqual([]);
    // A "$$" inside a fence is the fence's.
    const parts = textParts("```figure\n{\"title\":\"$$\"}\n```\n\nthen $$x$$");
    expect(parts.map((p) => p.kind)).toEqual(["fence", "text", "math"]);
  });

  it("treats a fence that never closes as prose, at the start of a text too", () => {
    const plain = '{"type":"flow","nodes":[{"id":"a","label":"A"}]}';
    expect(textParts(`\`\`\`figure\n${plain}`)).toEqual([{ kind: "text", text: `\`\`\`figure\n${plain}` }]);
    expect(fencedBlocks("```sketch\nx = rect", "sketch")).toEqual([]);
  });

  it("closes a figure fence on the same line as its JSON at the first ```, without swallowing the next block", () => {
    const text = '```figure\n{"type":"flow"}```\nmiddle\n```sketch\nx = rect "X"\n```';
    expect(fencedBlocks(text, "figure").map((b) => b.body)).toEqual(['{"type":"flow"}']);
    expect(fencedBlocks(text, "sketch").map((b) => b.body)).toEqual(['x = rect "X"']);
    expect(withoutFencedBlocks(text, "figure")).toBe('\nmiddle\n```sketch\nx = rect "X"\n```');
  });

  it("closes any other fence at the first ```, as before", () => {
    expect(textParts("a ```js\nx```b").map((p) => [p.kind, p.text])).toEqual([
      ["text", "a "],
      ["fence", "```js\nx```"],
      ["text", "b"],
    ]);
  });

  it("takes out a block left open at the end (a reply cut off)", () => {
    expect(withoutFencedBlocks('Here.\n```figure\n{"type":"flow"', "figure")).toBe("Here.\n");
  });

  it("reads 200 KB of fences that never close in linear time", () => {
    for (const unit of ["```figure\nA```", "```figure\nA", "$$ ```figure\n", "```", "\n```x\n"]) {
      const text = unit.repeat(Math.ceil(200_000 / unit.length));
      const started = performance.now();
      textParts(text);
      fencedBlocks(text, "figure");
      expect(performance.now() - started).toBeLessThan(50);
    }
  });
});
