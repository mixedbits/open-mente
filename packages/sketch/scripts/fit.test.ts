import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CARD_HEIGHT, fitScale, GROW_AT_MOST, INK_AT_MOST, inkFor, LEAST_TEXT, leastScale, type PictureSize, sizeOfStill } from "../src/fit.ts";
import { GALLERY } from "../src/gallery.ts";
import { read, still } from "../src/index.ts";

/** The 12 pictures the tutor wrote on 2026-12-19 (the drawing baseline), as written. */
const BASELINE_DIR = new URL("../../../docs/experiments/drawing-baseline-2026-12-19/", import.meta.url);
const BASELINE = readdirSync(BASELINE_DIR)
  .filter((file) => file.endsWith(".sketch"))
  .map((file) => ({ name: file, text: readFileSync(new URL(file, BASELINE_DIR), "utf8") }));
const SKETCHES = [...BASELINE, ...GALLERY.map((g) => ({ name: g.name, text: g.text }))];

/** A lesson's card (680 px less its padding), a phone's, and a wide window's. */
const CARDS = [646, 324, 1100];

/** How large a picture's text of `size` is on the page at `scale`, drawn with the ink for that scale. */
function textOnPage(size: number, scale: number): number {
  return size * scale * inkFor(scale);
}

function attributes(svg: string, name: string): number[] {
  return [...svg.matchAll(new RegExp(` ${name}="([\\d.]+)"`, "g"))].map((m) => Number(m[1]));
}

describe("a picture fitted to its card (DW2)", () => {
  it("has the 12 baseline sketches and the gallery to fit", () => {
    expect(BASELINE).toHaveLength(12);
    expect(GALLERY.length).toBeGreaterThan(10);
  });

  it.each(CARDS)("covers at least 70%% of a %i px card's width or of its greatest height, or is at its least size", (card) => {
    for (const sketch of SKETCHES) {
      const size = sizeOfStill(still(read(sketch.text)).svg);
      const scale = fitScale(size, card);
      const ofWidth = (size.width * scale) / card;
      const ofHeight = (size.height * scale) / CARD_HEIGHT;
      const atLeast = scale === leastScale(size);
      expect(Math.max(ofWidth, ofHeight) >= 0.7 || atLeast, `${sketch.name} at ${card}: ${ofWidth.toFixed(2)} across, ${ofHeight.toFixed(2)} down`).toBe(true);
      // Never past the card's greatest height or its width, unless it is at its least size (it then scrolls).
      if (!atLeast) {
        expect(size.width * scale).toBeLessThanOrEqual(card + 1e-6);
        expect(size.height * scale).toBeLessThanOrEqual(CARD_HEIGHT + 1e-6);
      }
    }
  });

  it.each(CARDS)("shows no text under 11 px in a %i px card, and none over 1.25 times its written size", (card) => {
    for (const sketch of SKETCHES) {
      const svg = still(read(sketch.text)).svg;
      const scale = fitScale(sizeOfStill(svg), card);
      for (const written of attributes(svg, "font-size")) {
        const shown = textOnPage(written, scale);
        expect(shown, `${sketch.name} at ${card}`).toBeGreaterThanOrEqual(LEAST_TEXT - 0.01);
        // The ink is kept to two places, so a little over at most.
        expect(shown, `${sketch.name} at ${card}`).toBeLessThanOrEqual(written * INK_AT_MOST * 1.02);
      }
    }
  });

  it("makes every baseline picture larger in a lesson's card than it was at 1.25 times its size", () => {
    for (const sketch of BASELINE) {
      const size = sizeOfStill(still(read(sketch.text)).svg);
      const before = Math.min(1.25, 646 / size.width);
      // The one portrait picture was taller than the card's greatest height before; it is now held to it.
      if (size.height * before > CARD_HEIGHT) continue;
      expect(fitScale(size, 646), sketch.name).toBeGreaterThan(before);
    }
  });

  it("reads a still's size and smallest text, whatever order its attributes are in", () => {
    expect(sizeOfStill('<svg xmlns="x" viewBox="0 0 370.5 136" width="370.5" height="136"><text font-size="12">a</text><text font-size="11">b</text></svg>')).toEqual({ width: 370.5, height: 136, smallestText: 11 });
    expect(sizeOfStill('<svg height="136" width="370.5"><path stroke-width="900"/></svg>')).toEqual({ width: 370.5, height: 136, smallestText: 12 });
  });

  it("never scales a picture so its smallest text is under 11 px: small text holds it at its own size", () => {
    expect(leastScale({ width: 400, height: 200, smallestText: 11 })).toBe(1);
    expect(leastScale({ width: 400, height: 200, smallestText: 12 })).toBeCloseTo(11 / 12);
    expect(leastScale({ width: 400, height: 200, smallestText: 15 })).toBeCloseTo(11 / 15);
    // Text smaller than 11 as written can't be made 11 by shrinking: it stays its own size.
    expect(leastScale({ width: 400, height: 200, smallestText: 6 })).toBe(1);
    expect(fitScale({ width: 2000, height: 200, smallestText: 12 }, 646)).toBeCloseTo(11 / 12);
  });

  it("holds at the limits: a 1 by 1 picture, a 10,000 wide one, an empty one, and cards that aren't a size", () => {
    const dot: PictureSize = { width: 1, height: 1, smallestText: 12 };
    expect(fitScale(dot, 646)).toBe(GROW_AT_MOST);
    const wide: PictureSize = { width: 10_000, height: 100, smallestText: 12 };
    expect(fitScale(wide, 646)).toBeCloseTo(11 / 12);
    expect(inkFor(fitScale(wide, 646))).toBe(1);
    // Nothing to read a size from: the default canvas and the usual text.
    for (const svg of ["", "<svg/>", '<svg width="0" height="-3">', '<svg width="NaN" height="1e999">']) {
      const size = sizeOfStill(svg);
      expect(size).toEqual({ width: 200, height: 120, smallestText: 12 });
      expect(fitScale(size, 646)).toBeCloseTo(646 / 200);
    }
    const usual: PictureSize = { width: 200, height: 120, smallestText: 12 };
    for (const card of [0, -5, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) expect(fitScale(usual, card)).toBeCloseTo(11 / 12);
    for (const broken of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
      const scale = fitScale({ width: broken, height: broken, smallestText: broken }, 646);
      expect(Number.isFinite(scale) && scale > 0).toBe(true);
    }
  });

  it("gives the ink for a scale: 1 up to 1.25 times, then what keeps text and strokes at 1.25 times", () => {
    expect(inkFor(0.5)).toBe(1);
    expect(inkFor(1.25)).toBe(1);
    expect(inkFor(2.5)).toBe(0.5);
    expect(inkFor(4, 2)).toBe(0.5);
    expect(inkFor(Number.NaN)).toBe(1);
    // No ink at all is never asked for: the renderer takes 0 as 1.
    expect(still(read("a = rect \"A\""), { ink: inkFor(Number.POSITIVE_INFINITY) }).svg).toBe(still(read("a = rect \"A\"")).svg);
  });
});

describe("a picture drawn with less ink (DW2)", () => {
  it("is the same picture, byte for byte, when no ink or an ink that isn't one is given", () => {
    for (const sketch of SKETCHES) {
      const scene = read(sketch.text);
      const plain = still(scene).svg;
      for (const ink of [1, 0, -1, 2, Number.NaN, Number.POSITIVE_INFINITY]) expect(still(scene, { ink }).svg, `${sketch.name} with ink ${ink}`).toBe(plain);
    }
  });

  it("draws every text, stroke and dash at half its size, and nothing else differently: same size, same elements", () => {
    for (const sketch of SKETCHES) {
      const scene = read(sketch.text);
      const plain = still(scene).svg;
      const half = still(scene, { ink: 0.5 }).svg;
      expect(sizeOfStill(half).width, sketch.name).toBe(sizeOfStill(plain).width);
      expect(sizeOfStill(half).height, sketch.name).toBe(sizeOfStill(plain).height);
      expect(half.match(/<[a-zA-Z]+/g), sketch.name).toEqual(plain.match(/<[a-zA-Z]+/g));
      for (const name of ["font-size", "stroke-width"]) {
        const written = attributes(plain, name);
        const drawn = attributes(half, name);
        expect(drawn, `${sketch.name} ${name}`).toHaveLength(written.length);
        written.forEach((value, k) => expect(Math.abs(drawn[k]! - value / 2), `${sketch.name} ${name}`).toBeLessThanOrEqual(0.006));
      }
    }
  });

  it("draws an arrowhead smaller with its line, and stops the line inside it", () => {
    const scene = read('a = rect "A"\nb = rect "B"\nrow a b gap 80\na -> b');
    const heads = (svg: string) => [...svg.matchAll(/class="sk-h" d="M([\d.-]+) ([\d.-]+)L([\d.-]+) /g)].map((m) => Math.abs(Number(m[1]) - Number(m[3])));
    const [plain] = heads(still(scene).svg);
    const [half] = heads(still(scene, { ink: 0.5 }).svg);
    expect(plain).toBeGreaterThan(3);
    expect(half! / plain!).toBeCloseTo(0.5, 1);
  });
});
