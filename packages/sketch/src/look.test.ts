import { describe, expect, it } from "vitest";
import { headLength } from "./geometry.ts";
import { DARK, LIGHT } from "./render.ts";
import { read, still } from "./index.ts";
import { labelBoxAt } from "./labels.ts";

// The look (D143 and its textbook polish): arrowheads that end exactly at a line's end with the line stopping inside
// them, labels beside their lines with a paper-coloured halo, links in full ink, and a dark palette for every colour.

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

  it("puts a link's label beside its line at the middle, above it, with a paper-coloured halo and no pill", () => {
    const scene = read('a = rect "A"\nb = rect "B"\nrow a b gap 80\na -> b "sends"');
    const out = still(scene).svg;
    expect(out).toMatch(new RegExp(`<text [^>]*stroke="${LIGHT.paper}" stroke-width="3" stroke-linejoin="round" paint-order="stroke">sends</text>`));
    expect(out).not.toMatch(/<rect [^>]*stroke-opacity/);
    const link = scene.items.find((it) => it.shape.kind === "link")!;
    if (link.shape.kind !== "link") throw new Error("no link");
    const [start, end] = [link.shape.pts[0]!, link.shape.pts.at(-1)!];
    const box = labelBoxAt(link, link.shape.labelAt!);
    expect((box.x0 + box.x1) / 2).toBeCloseTo((start[0] + end[0]) / 2);
    // Clear of its line: its box ends above it.
    expect(box.y1).toBeLessThan(start[1]);
    expect(start[1] - box.y1).toBeLessThan(6);
  });

  it("stops a link's arrowhead a little short of the shape it points at", () => {
    const scene = read('a = rect "A"\nb = rect "B"\nrow a b gap 80\na -> b');
    const link = scene.items.find((it) => it.shape.kind === "link")!;
    if (link.shape.kind !== "link") throw new Error("no link");
    const end = link.shape.pts.at(-1)!;
    const tip = pointsOf(/<path class="sk-h" d="([^"]+)"/.exec(still(scene).svg)![1]!)[0]!;
    expect(end[0] - tip[0]).toBeCloseTo(2.5);
  });

  it("draws a wire into a part's terminal with square ends, run on into the part's lead", () => {
    const out = still(read("use circuits\nr = resistor\nc = corner at (60, 0)\nr.b -- c")).svg;
    expect(out).toMatch(/<path d="M[^"]+" class="sk-d" [^>]*stroke-linecap="butt"/);
  });

  it("gives links into the same shape their own arrowheads, apart", () => {
    const out = still(read("use systems\na1 = server \"A\"; a2 = server \"B\"\nk = cache \"K\"; db = database \"D\"\na1 -> k; a2 -> k; a1 -> db; a2 -> db\nlayout graph")).svg;
    const tips = [...out.matchAll(/<path class="sk-h" d="M([\d.-]+) ([\d.-]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(tips).toHaveLength(4);
    for (const [k, a] of tips.entries()) {
      for (const b of tips.slice(k + 1)) expect(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!)).toBeGreaterThan(6);
    }
  });

  it("rounds a laid-out link's square corners a little", () => {
    const out = still(read('a = rect "A"\nb = rect "B"\nc = rect "C"\na -> b\na -> c\nlayout graph')).svg;
    expect(out).toContain(`class="sk-d" stroke="${LIGHT.ink}"`);
    expect(out).toMatch(new RegExp(`<path d="M[^"]*Q[^"]*" class="sk-d" stroke="${LIGHT.ink}"`));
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
