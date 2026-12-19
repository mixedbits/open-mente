import { describe, expect, it } from "vitest";
import { readMarkdown } from "../worksheet/markdown.ts";
import { drawingSvg, drawingsIn, parseDrawing } from "./drawings.ts";

/** Where a number `w` wide written at x begins, by its text-anchor. */
function leftEdge(anchor: string, x: number, w: number): number {
  if (anchor === "end") return x - w;
  if (anchor === "start") return x;
  return x - w / 2;
}

/** The texts of a picture's group of texts of a size. */
function group(svg: string, size: number): string {
  const found = [...svg.matchAll(/<g font-size="([\d.]+)"[^>]*>(.*?)<\/g>/g)].find((m) => Number(m[1]) === size);
  return found ? found[2]! : "";
}

describe("drawings made by code (LR4, D101)", () => {
  it("reads a name and its numbers", () => {
    expect(parseDrawing("ten-frame 7")).toEqual({ kind: "ten-frame", count: 7 });
    expect(parseDrawing("  Ten-Frame   14 ")).toEqual({ kind: "ten-frame", count: 14 });
    expect(parseDrawing("number-line 0 10 3 7")).toEqual({ kind: "number-line", from: 0, to: 10, marks: [3, 7] });
    expect(parseDrawing("number-line -5 5")).toEqual({ kind: "number-line", from: -5, to: 5, marks: [] });
    expect(parseDrawing("fraction-bars 3/4, 2/3")).toEqual({ kind: "fraction-bars", fractions: [{ n: 3, d: 4 }, { n: 2, d: 3 }] });
    expect(parseDrawing("hundred-chart 5 10 15 5")).toEqual({ kind: "hundred-chart", marked: [5, 10, 15] });
    expect(parseDrawing("hundred-chart")).toEqual({ kind: "hundred-chart", marked: [] });
    expect(parseDrawing("algebra-tiles 1 3 -2")).toEqual({ kind: "algebra-tiles", squares: 1, xs: 3, units: -2 });
  });

  it("leaves out what it can't draw exactly", () => {
    for (const line of [
      "",
      "pie-chart 3",
      "ten-frame",
      "ten-frame 21",
      "ten-frame -1",
      "ten-frame seven",
      "ten-frame 7 8",
      "ten-frame 7.5",
      "number-line 10 0",
      "number-line 0 5000",
      "number-line 0 1000",
      `hundred-chart ${"7 ".repeat(250)}`,
      "number-line 0 10 11",
      "number-line 0 10 1 2 3 4 5 6 7 8 9 10 0",
      "fraction-bars 5/4",
      "fraction-bars 1/0",
      "fraction-bars 1/13",
      "fraction-bars 1/2 1/3 1/4 1/5 1/6",
      "fraction-bars 0.5",
      "hundred-chart 0",
      "hundred-chart 101",
      "algebra-tiles 0 0 0",
      "algebra-tiles 5 0 0",
      "algebra-tiles 1 2",
      'ten-frame 7"/><script>alert(1)</script>',
      "ten-frame 7 <svg onload=x>",
      "ten-frame 99999999999999999999",
      "ten-frame 1e1",
      "ten-frame 0x7",
    ])
      expect(parseDrawing(line), line).toBeNull();
  });

  it("draws from the numbers alone: a picture with nothing in it but shapes and numbers", () => {
    const all = ["ten-frame 0", "ten-frame 7", "ten-frame 20", "number-line 0 10 3 7", "number-line -20 20", "number-line 0 900 250", "number-line -999 999 -998 -997 5", "fraction-bars 3/4 2/3 0/1 12/12", "hundred-chart 5 10 15", "algebra-tiles 4 8 12", "algebra-tiles -2 -3 -5", "algebra-tiles 0 0 1"];
    for (const line of all) {
      const d = drawingSvg(parseDrawing(line)!);
      expect(d.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ')).toBe(true);
      // Only the elements and attributes the drawings are built from; no script, link, style, image or handler.
      expect([...new Set([...d.svg.matchAll(/<([a-z]+)/g)].map((m) => m[1]))].every((t) => ["svg", "style", "g", "rect", "circle", "path", "text"].includes(t!)), line).toBe(true);
      // The one style block is the app's own: dark-mode colours for colours, nothing else.
      expect(d.svg.match(/<style>[\s\S]*?<\/style>/g), line).toEqual([expect.stringMatching(/^<style>@media \(prefers-color-scheme:dark\)\{(\[(fill|stroke)="#[0-9a-f]{6}"\]\{(fill|stroke):#[0-9a-f]{6}\})+\}(@media \(max-width:\d+px\)\{(\[font-size="[\d.]+"\]\{font-size:[\d.]+px\})+(\.k\{display:none\})?\})?<\/style>$/)]);
      expect(/\son[a-z]+=|href|style=|url\(|<!|&/i.test(d.svg), line).toBe(false);
      expect(d.svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(d.width).toBeGreaterThan(40);
      expect(d.width).toBeLessThanOrEqual(760); // (on paper it is at most 460pt wide, inside a page's text width)
      expect(d.height).toBeGreaterThan(40);
      expect(d.alt.length).toBeGreaterThan(10);
    }
    expect((drawingSvg(parseDrawing("ten-frame 7")!).svg.match(/<circle/g) ?? []).length).toBe(7);
    expect((drawingSvg(parseDrawing("ten-frame 14")!).svg.match(/<circle/g) ?? []).length).toBe(14);
    expect(drawingSvg(parseDrawing("ten-frame 14")!).alt).toBe("A ten-frame with 14 counters: one full frame of ten and 4 more.");
    expect(drawingSvg(parseDrawing("number-line 0 10 7 3")!).alt).toBe("A number line from 0 to 10, with 3, 7 marked.");
    expect(drawingSvg(parseDrawing("fraction-bars 3/4")!).alt).toBe("Fraction bars: 3 of 4 equal parts shaded.");
    expect(drawingSvg(parseDrawing("algebra-tiles 1 3 -2")!).alt).toBe("Algebra tiles: 1 x-squared tile, 3 x tiles, 2 negative unit tiles.");
  });

  it("a number line's numbers never touch, whatever its ends", () => {
    for (const line of ["number-line 0 10", "number-line -20 20", "number-line 100 200", "number-line -999 -899", "number-line -999 999", "number-line 3 47", "number-line 0 999", "number-line 990 999"]) {
      const svg = drawingSvg(parseDrawing(line)!).svg;
      const labels = [...group(svg, 14).matchAll(/<text x="([\d.]+)" y="([\d.]+)"(?: class="k")?>(−?\d+)<\/text>/g)].map((m) => ({ x: Number(m[1]), chars: m[3]!.length }));
      expect(labels.length, line).toBeGreaterThanOrEqual(2);
      expect(labels.length, line).toBeLessThanOrEqual(21);
      for (let i = 1; i < labels.length; i++) expect(labels[i]!.x - labels[i - 1]!.x, line).toBeGreaterThanOrEqual(((labels[i]!.chars + labels[i - 1]!.chars) / 2) * 7.5);
    }
    // On a phone, where the numbers are half again as large, the ones left numbered don't touch either.
    for (const line of ["number-line 0 10", "number-line 0 20", "number-line -20 20", "number-line -999 999", "number-line 3 47", "number-line 990 999"]) {
      const shown = [...group(drawingSvg(parseDrawing(line)!).svg, 14).matchAll(/<text x="([\d.]+)" y="[\d.]+">(−?\d+)<\/text>/g)].map((m) => ({ x: Number(m[1]), chars: m[2]!.length }));
      expect(shown.length, line).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < shown.length; i++) expect(shown[i]!.x - shown[i - 1]!.x, line).toBeGreaterThanOrEqual(((shown[i]!.chars + shown[i - 1]!.chars) / 2) * 0.6 * 21 + 2);
    }
    // Numbers to 20, for the youngest, go by ones (on a phone, by twos).
    const toTwenty = drawingSvg(parseDrawing("number-line 0 20")!).svg;
    expect([...group(toTwenty, 14).matchAll(/<text /g)]).toHaveLength(21);
    expect([...group(toTwenty, 14).matchAll(/ class="k"/g)]).toHaveLength(10);
    // Marks next to each other: the second's number is set a line higher.
    const ys = [...group(drawingSvg(parseDrawing("number-line 0 100 50 51")!).svg, 15).matchAll(/y="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(new Set(ys).size).toBe(2);
  });

  it("a block gives its drawings in order, at most four, without the lines that aren't drawings", () => {
    expect(drawingsIn("ten-frame 3\nnot a drawing\nfraction-bars 1/2").map((d) => d.alt)).toEqual(["A ten-frame with 3 counters.", "Fraction bars: 1 of 2 equal parts shaded."]);
    expect(drawingsIn(Array.from({ length: 9 }, (_, i) => `ten-frame ${i}`).join("\n"))).toHaveLength(4);
    expect(drawingsIn("#read(\"/etc/passwd\")")).toEqual([]);
    expect(drawingsIn("ten-frame 1\nten-frame 2\nten-frame 3", 2)).toHaveLength(2);
    expect(drawingsIn("ten-frame 1", 0)).toEqual([]);
  });

  it("on paper a draw block is its pictures, and nothing of the block's text reaches the page", () => {
    const kinds = (text: string) => readMarkdown(text).map((b) => b.kind);
    const blocks = readMarkdown('How many counters?\n\n```draw\nten-frame 7\n#read("/etc/passwd")\n```\n\nWrite the number.');
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "drawing", "paragraph"]);
    expect(JSON.stringify(blocks)).not.toMatch(/passwd|ten-frame 7/);
    // A block with no drawing in it is left out, not shown as code.
    expect(kinds("Look.\n\n```draw\npie 3\n```\n\nDone.")).toEqual(["paragraph", "paragraph"]);
    // Spaces after the language, as the screen also reads it.
    expect(kinds("```draw  \nten-frame 7\n```")).toEqual(["drawing"]);
    // A text has at most four drawings, however many blocks it has: the rest are left out.
    expect(kinds(Array.from({ length: 300 }, () => "```draw\nhundred-chart 1 2\nhundred-chart 3 4\n```").join("\n"))).toEqual(["drawing", "drawing", "drawing", "drawing"]);
    // Other fenced code is still code.
    expect(kinds("```python\nprint(1)\n```")).toEqual(["code"]);
  });

  it("has the textbook look: dark-mode colours for the screen, never pure black, real minus signs, arrow tips at the line's ends (LR4b)", () => {
    for (const line of ["ten-frame 14", "number-line -20 20 -5 5", "fraction-bars 3/4", "hundred-chart 5", "algebra-tiles -1 2 -3"]) {
      const { svg } = drawingSvg(parseDrawing(line)!);
      expect(svg, line).toContain("@media (prefers-color-scheme:dark)");
      expect(svg, line).not.toMatch(/#000\b|#000000|black/i);
      // Its words are numbers and the tiles' names, as before: nothing a writer typed.
      for (const t of svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)) expect(t[1], line).toMatch(/^(−?\d{1,3}|−?x²?|−?1)$/);
    }
    const { svg, width } = drawingSvg(parseDrawing("number-line -20 20 -5 5")!);
    expect(svg).toContain(">−20<");
    expect(svg).not.toMatch(/>-\d/);
    // The line runs into both arrowheads, whose tips are its ends.
    const [, from, y, to] = /<path d="M([\d.]+) ([\d.]+)H([\d.]+)"/.exec(svg)!;
    const tips = [...svg.matchAll(/M([\d.]+) ([\d.]+)L([\d.]+) /g)].filter((m) => m[2] === y).map((m) => ({ tip: Number(m[1]), back: Number(m[3]) }));
    expect(tips).toHaveLength(2);
    const [left, right] = tips as [{ tip: number; back: number }, { tip: number; back: number }];
    expect(left.tip).toBeLessThan(Number(from));
    expect(left.back).toBeGreaterThan(Number(from));
    expect(right.tip).toBeGreaterThan(Number(to));
    expect(right.back).toBeLessThan(Number(to));
    expect(width - right.tip).toBe(left.tip);
  });

  it("keeps marks' dots and numbers apart and inside the picture, however close, on a computer and on a phone (LR4b)", () => {
    const lines = [
      "number-line 0 100 50 51",
      "number-line 0 100 50 51 52",
      "number-line 0 100 30 33 34",
      "number-line 0 100 50 53 56",
      "number-line 0 100 10 11 60 62",
      "number-line 0 100 1 2 3 4 5 6 7 8 9 10",
      "number-line -999 999 -998 -997 5",
      "number-line -999 999 -999 999 -1 0 1",
      "number-line -50 50 -50 -49",
      "number-line 0 10 3 7",
      "number-line 0 100 20 22 26 30 33 40 44",
      "number-line 0 20 0 1 19 20",
      "number-line -999 999 -999 -900 -850 900 999",
      "number-line 0 20 5 6 7 8",
      "number-line 0 100 10 15 20",
    ];
    for (const line of lines) {
      const { svg, width } = drawingSvg(parseDrawing(line)!);
      const dots = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"\/>/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), r: Number(m[3]) }));
      const numbers = [...group(svg, 15).matchAll(/<text x="([\d.]+)" y="([\d.]+)"(?: text-anchor="(end|start)")?>([^<]+)<\/text>/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), anchor: m[3] ?? "middle", chars: m[4]!.length }));
      expect(dots, line).toHaveLength(numbers.length);
      for (let i = 0; i < dots.length; i++)
        for (let j = i + 1; j < dots.length; j++) expect(Math.hypot(dots[i]!.x - dots[j]!.x, dots[i]!.y - dots[j]!.y), line).toBeGreaterThanOrEqual(dots[i]!.r + dots[j]!.r + 1);
      // Each number as a box, at a computer's size (15) and a phone's (half as large again).
      for (const size of [15, 22.5]) {
        const boxes = numbers.map((n) => {
          const w = n.chars * 0.6 * size;
          const left = leftEdge(n.anchor, n.x, w);
          return { left, right: left + w, top: n.y - 0.72 * size, bottom: n.y };
        });
        const discs = dots.map((d) => ({ left: d.x - d.r, right: d.x + d.r, top: d.y - d.r, bottom: d.y + d.r }));
        const apart = (a: (typeof boxes)[number], b: (typeof boxes)[number]) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        boxes.forEach((box, i) => {
          expect(box.left, `${line} at ${size}`).toBeGreaterThanOrEqual(0);
          expect(box.right, `${line} at ${size}`).toBeLessThanOrEqual(width);
          expect(box.top, `${line} at ${size}`).toBeGreaterThanOrEqual(0);
          for (let j = i + 1; j < boxes.length; j++) expect(apart(box, boxes[j]!), `${line}: numbers ${i} and ${j} at ${size}`).toBe(true);
          for (const disc of discs) expect(apart(box, disc), `${line}: number ${i} and a dot at ${size}`).toBe(true);
          // The dot nearest its number's middle, of those under or beside it, is its own (of dots as high, the one nearer
          // across: a number lifted a row over its own dot on the line).
          const middle = box.bottom - 0.36 * size;
          const centre = (box.left + box.right) / 2;
          const near = dots.map((d, k) => ({ k, off: Math.abs(d.y - middle), across: Math.abs(d.x - centre) })).filter(({ k }) => dots[k]!.x >= box.left - 10 && dots[k]!.x <= box.right + 10);
          near.sort((a, b) => a.off - b.off || a.across - b.across);
          expect(near[0]?.k, `${line}: number ${i}'s nearest dot at ${size}`).toBe(i);
        });
      }
    }
  });

  it("for paper: the light colours as attributes, no style sheet; the same picture otherwise (LR4b)", () => {
    for (const line of ["ten-frame 14", "number-line -20 20 -5 5", "number-line 0 20", "fraction-bars 3/4 2/3", "hundred-chart 5", "algebra-tiles -1 2 -3"]) {
      const screen = drawingSvg(parseDrawing(line)!);
      const paper = drawingSvg(parseDrawing(line)!, true);
      expect(paper.svg, line).not.toMatch(/<style|@media/);
      expect(paper.alt).toBe(screen.alt);
      if (!line.startsWith("fraction-bars")) expect(paper.svg, line).toBe(screen.svg.replace(/<style>[\s\S]*?<\/style>/, ""));
    }
    // Fraction bars on paper: one colour, and ink lines between every part, so shaded and plain parts differ in grey too.
    const bars = drawingSvg(parseDrawing("fraction-bars 3/4 2/3 5/6")!, true).svg;
    expect(new Set([...bars.matchAll(/<path d="[^"]*" fill="(#[0-9a-f]{6})"\/>/g)].map((m) => m[1]))).toEqual(new Set(["#ec7c34"]));
    expect(bars).not.toMatch(/stroke="#ffffff"/);
    // A worksheet's draw block is drawn for paper.
    const [block] = readMarkdown("```draw\nfraction-bars 3/4\n```");
    expect(block!.kind === "drawing" && block!.drawing.svg).not.toContain("<style");
  });

  it("keeps marks on the line unless their dots would touch: counting on stays flat, close ones rise as a tower (LR4b)", () => {
    const heights = (line: string) => [...drawingSvg(parseDrawing(line)!).svg.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)"/g)].map((m) => Number(m[1]));
    for (const line of ["number-line 0 20 5 6 7 8", "number-line 0 20 8 9", "number-line 0 100 10 15 20", "number-line 0 10 3 7"]) expect(new Set(heights(line)).size, line).toBe(1);
    for (const line of ["number-line 0 100 50 51 52", "number-line 0 100 1 2 3 4 5 6 7 8 9 10"]) expect(new Set(heights(line)).size, line).toBe(heights(line).length);
  });
});
