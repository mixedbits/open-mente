import { describe, expect, it } from "vitest";
import { DARK, headLength, LIGHT } from "./render.ts";
import { read, still } from "./index.ts";

// The look (D143 and its textbook polish): arrowheads that end exactly at a line's end with the line stopping inside
// them, labels over a line backed by paper, links a step lighter than shapes, and a dark palette for every colour.

/** The numbers of a path's `d`, as points. */
function pointsOf(d: string): [number, number][] {
  const numbers = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const pts: [number, number][] = [];
  for (let k = 0; k + 1 < numbers.length; k += 2) pts.push([numbers[k]!, numbers[k + 1]!]);
  return pts;
}

describe("the look of a sketch", () => {
  const svg = still(read("arrow (0, 0) (100, 0)")).svg;
  const line = /<path d="([^"]+)" class="sk-d"/.exec(svg)![1]!;
  const head = /<path class="sk-h" d="([^"]+)"/.exec(svg)![1]!;

  it("puts an arrowhead's tip exactly at the line's end, and stops the line inside the head", () => {
    const tip = pointsOf(head)[0]!;
    const lineEnd = pointsOf(line).at(-1)!;
    expect(tip).toEqual([100, 0]);
    const short = tip[0] - lineEnd[0];
    expect(short).toBeGreaterThan(1.25 / 2);
    expect(short).toBeLessThan(headLength(1.25) * 0.62);
  });

  it("curves an arrowhead's back inward", () => {
    expect(head).toMatch(/^M[^LQ]+L[^LQ]+Q[^LQ]+Z$/);
  });

  it("backs a line's label with paper, and draws a link a step lighter than the shapes it joins", () => {
    const out = still(read('a = rect "A"\nb = rect "B"\nrow a b gap 80\na -> b "sends"')).svg;
    expect(out).toMatch(new RegExp(`<rect [^>]*fill="${LIGHT.paper}"/><text [^>]*>sends</text>`));
    expect(out).toContain(`class="sk-d" stroke="${LIGHT.line}"`);
    expect(out).toContain(`class="sk-d" stroke="${LIGHT.ink}"`);
  });

  it("rounds a laid-out link's square corners a little", () => {
    const out = still(read('a = rect "A"\nb = rect "B"\nc = rect "C"\na -> b\na -> c\nlayout graph')).svg;
    expect(out).toContain(`class="sk-d" stroke="${LIGHT.line}"`);
    expect(out).toMatch(new RegExp(`<path d="M[^"]*Q[^"]*" class="sk-d" stroke="${LIGHT.line}"`));
  });

  it("names the font once, on the picture", () => {
    const out = still(read('a = rect "A"\nb = rect "B"\na -> b "x"')).svg;
    expect(out.match(/font-family=/g)).toHaveLength(1);
    expect(out).toMatch(/^<svg [^>]*font-family=/);
  });

  it("has a dark colour for every light one, lighter than the dark paper it is drawn on", () => {
    expect(Object.keys(DARK).sort()).toEqual(Object.keys(LIGHT).sort());
    const lightness = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
    for (const key of Object.keys(LIGHT) as (keyof typeof LIGHT)[]) {
      if (key === "paper") continue;
      expect(DARK[key]).not.toBe(LIGHT[key]);
      expect(lightness(DARK[key])).toBeGreaterThan(lightness(DARK.paper) + 200);
    }
  });
});
