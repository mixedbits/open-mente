import { describe, expect, it } from "vitest";
import { readGraphs } from "./graph.ts";
import { played, reshaped, sliderLetters, snapped, SLIDER, withSliders } from "./graphSliders.ts";
import { liftExactTimeLimits } from "./graphLimit.ts";

// What a limit reads as mustn't depend on how busy the machine is (T11).
liftExactTimeLimits();

describe("sliders for letters with no value (GC1)", () => {
  it("gives a slider to each letter with no value, and none to an axis", () => {
    expect(sliderLetters("y = a*x^2 + b")).toEqual(["a", "b"]);
    expect(sliderLetters("y = a*sin(b*x)\ny = c")).toEqual(["a", "b", "c"]);
    expect(sliderLetters("x^2 + y^2 = r^2")).toEqual(["r"]);
    expect(sliderLetters("z = k*x*y")).toEqual(["k"]);
    expect(sliderLetters("r = a*theta")).toEqual(["a"]);
    expect(sliderLetters("f(x) = m*x")).toEqual(["m"]);
    expect(sliderLetters("$y = \\frac{a}{x}$")).toEqual(["a"]);
    // The name solved for is drawn, not given a value.
    expect(sliderLetters("P = k*x")).toEqual(["k"]);
  });

  it("gives none to a letter with a value, or to a curve's own variable", () => {
    expect(sliderLetters("a = 2\ny = a * exp(-x^2)")).toEqual([]);
    expect(sliderLetters("y = x^2\ny = 2x - 1")).toEqual([]);
    expect(sliderLetters("sin(t)")).toEqual([]);
    expect(sliderLetters("y = sin(t)")).toEqual([]);
    expect(sliderLetters("r = 1 + cos(theta)")).toEqual([]);
    expect(sliderLetters("r = 3\nx^2 + y^2 = r^2")).toEqual([]);
    expect(sliderLetters("y = e^x + pi")).toEqual([]);
    expect(sliderLetters("lim x->2 (x^2 - 4)/(x - 2)")).toEqual([]);
    // A value built on a letter with no value: that letter gets one.
    expect(sliderLetters("b = 2a\ny = b*x")).toEqual(["a"]);
  });

  it("draws a curve with its letters at the sliders' values, not a surface over them", () => {
    const text = "y = a*x^2 + b";
    const read = readGraphs(withSliders(text, sliderLetters(text), { a: { ...SLIDER, value: 2 }, b: { ...SLIDER, value: -1 } }));
    expect(read).toHaveLength(1);
    const g = read[0]!.parsed.graph;
    if (g.kind !== "curve") throw new Error(`drawn as ${g.kind}`);
    expect(g.f(3)).toBe(17);
    // Several, each with the sliders' values; a slider never given a value starts at 1.
    const two = readGraphs(withSliders("y = a*x\ny = x + c", ["a", "c"], { a: { ...SLIDER, value: 3 } })).map((p) => p.parsed.graph);
    expect(two.map((g) => (g.kind === "curve" ? g.f(2) : NaN))).toEqual([6, 3]);
    // A horizontal line beside another curve stays a line of its own, not a value for y.
    const flat = readGraphs(withSliders("y = c\ny = x^2", ["c"], { c: { ...SLIDER, value: 2 } }));
    expect(flat.map((p) => p.text)).toEqual(["y = c", "y = x^2"]);
  });

  it("keeps a value on its slider's steps and between its ends", () => {
    const s = { value: 0, min: -1, max: 1, step: 0.25 };
    expect(snapped(s, 0.3)).toBe(0.25);
    expect(snapped(s, 7)).toBe(1);
    expect(snapped({ ...SLIDER }, 0.1 + 0.2)).toBe(0.3);
  });

  it("plays from one end to the other and back", () => {
    let s = { value: 9.95, min: -10, max: 10, step: 0.1 };
    let next = played(s, 1);
    expect(next).toEqual({ value: 10, direction: -1 });
    s = { ...s, value: next.value };
    next = played(s, next.direction);
    expect(next.value).toBe(9.8);
    expect(played({ value: 0, min: 0, max: 3, step: 1 }, 1)).toEqual({ value: 1, direction: 1 });
  });

  it("takes new ends and steps only when they make sense", () => {
    expect(reshaped(SLIDER, { min: 20 })).toBeNull();
    expect(reshaped(SLIDER, { step: 0 })).toBeNull();
    expect(reshaped(SLIDER, { max: Number.NaN })).toBeNull();
    expect(reshaped({ ...SLIDER, value: 8 }, { max: 5 })).toEqual({ value: 5, min: -10, max: 5, step: 0.1 });
  });
});
