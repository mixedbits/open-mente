import { describe, expect, it } from "vitest";
import { blockProblems, figureFault, geometryBlocks } from "./figure-check.ts";
import { figureDisagreements, parseGeometry } from "./geometry.ts";

const check = (...lines: string[]) => figureDisagreements(parseGeometry(lines.join("\n"))!);

const TRAPEZOID = ["A = (0, 0)", "B = (8, 0)", "C = (6, 4)", "D = (2, 4)", "polygon A B C D"];

describe("figures that agree with their words (GM3)", () => {
  it("finds nothing wrong with a figure drawn as it is labelled", () => {
    expect(check(...TRAPEZOID, "side A B: 8 cm", "side D C: 4 cm", "height D to A B: 4 cm", "parallel A B, D C")).toEqual([]);
    // Drawn at another scale than its labels: only proportions count.
    expect(check("A = (0, 0)", "B = (4, 0)", "C = (4, 3)", "polygon A B C", "side A B: 8 m", "side B C: 6 m", "side A C: 10 m", "right angle A B C")).toEqual([]);
    // Rounded labels are close enough: the hypotenuse of a 4 by 4 right triangle is 5.66.
    expect(check("A = (0, 0)", "B = (4, 0)", "C = (4, 4)", "polygon A B C", "side A B: 4 cm", "side A C: 5.7 cm")).toEqual([]);
  });

  it("finds sides and heights not drawn in the proportions of their labels", () => {
    const found = check("A = (0, 0)", "B = (8, 0)", "C = (8, 4)", "D = (0, 4)", "polygon A B C D", "side A B: 8 cm", "side D C: 4 cm");
    expect(found).toEqual(["side AB is labelled 8 cm and drawn 1× as long as side DC, labelled 4 cm (it should be 2×)"]);
    const height = check(...TRAPEZOID, "side A B: 8 cm", "height D to A B: 6 cm");
    expect(height).toEqual(["side AB is labelled 8 cm and drawn 2× as long as the height from D to AB, labelled 6 cm (it should be 1.33×)"]);
    // A label named first is a measurement, with a unit or without.
    expect(check(...TRAPEZOID, "side A B: AB = 8 cm", "side D C: 2 cm")).toHaveLength(1);
    const square = ["A = (0, 0)", "B = (4, 0)", "C = (4, 4)", "D = (0, 4)", "polygon A B C D"];
    expect(check(...square, "side A B: AB = 8", "side C D: CD = 4")).toEqual(["side AB is labelled AB = 8 and drawn 1× as long as side CD, labelled CD = 4 (it should be 2×)"]);
  });

  it("leaves alone labels that aren't measurements, and lengths in different units", () => {
    const labels = ["x", "2a", "?", "a + b", "3x", "8 cm²"];
    for (const label of labels) expect(check(...TRAPEZOID, `side A B: ${label}`, "side D C: 9 cm")).toEqual([]);
    // Different units, and a number without a unit beside one with: not compared.
    expect(check(...TRAPEZOID, "side A B: 8 cm", "side D C: 40 mm")).toEqual([]);
    expect(check(...TRAPEZOID, "side A B: 8", "side D C: 40 cm")).toEqual([]);
    // Sides numbered for a young learner: bare numbers are names, not lengths.
    const square = ["A = (0, 0)", "B = (4, 0)", "C = (4, 4)", "D = (0, 4)", "polygon A B C D"];
    expect(check(...square, "side A B: 1", "side B C: 2", "side C D: 3", "side D A: 4")).toEqual([]);
    // A number times a letter is an expression: "2a" and "4a" aren't compared.
    expect(check(...square, "side A B: 2a", "side B C: 4a")).toEqual([]);
    // A height without a label, and one labelled with a letter.
    expect(check(...TRAPEZOID, "side A B: 8 cm", "height D to A B", "height C to A B: h")).toEqual([]);
  });

  it("finds a right angle that isn't one", () => {
    expect(check("A = (0, 3)", "B = (0, 0)", "C = (4, 0)", "polygon A B C", "right angle A B C")).toEqual([]);
    expect(check("A = (1, 3)", "B = (0, 0)", "C = (4, 0)", "polygon A B C", "right angle A B C")).toEqual(["the right angle ABC is drawn 72°"]);
  });

  it("finds an angle not drawn as labelled, taking a label of the reflex angle as the same angle", () => {
    const sixty = ["O = (0, 0)", "A = (4, 0)", "B = rotate A about O by 60°", "segment O A", "segment O B"];
    expect(check(...sixty, "angle A O B: 60°")).toEqual([]);
    expect(check(...sixty, "angle A O B: x = 61°")).toEqual([]);
    expect(check(...sixty, "angle A O B: 300°")).toEqual([]);
    expect(check(...sixty, "angle A O B: θ")).toEqual([]);
    expect(check(...sixty, "angle A O B: 2x")).toEqual([]);
    expect(check(...sixty, "angle A O B: 45°")).toEqual(["angle AOB is labelled 45° and drawn 60°"]);
  });

  it("finds sides marked equal or parallel that aren't drawn so", () => {
    const square = ["A = (0, 0)", "B = (4, 0)", "C = (4, 4)", "D = (0, 4)", "polygon A B C D"];
    expect(check(...square, "equal A B, B C, C D, D A", "parallel A B, D C", "parallel A D, B C")).toEqual([]);
    const oblong = ["A = (0, 0)", "B = (6, 0)", "C = (6, 4)", "D = (0, 4)", "polygon A B C D"];
    expect(check(...oblong, "equal A B, B C")).toEqual(["AB, BC are marked equal, but AB is drawn 1.5× as long as BC"]);
    expect(check(...TRAPEZOID, "parallel A D, B C")).toEqual(["AD and BC are marked parallel, but are drawn 53° apart"]);
  });

  it("checks radii and diameters against their circle and against each other", () => {
    expect(check("O = (0, 0)", "circle O radius 3", "radius O: 3 cm", "diameter O at 90°: 6 cm")).toEqual([]);
    expect(check("O = (0, 0)", "circle O radius 3", "radius O: 3 cm", "diameter O at 90°: 8 cm")).toEqual(["the diameter of the circle at O is labelled 8 cm and drawn 2× as long as the radius of the circle at O, labelled 3 cm (it should be 2.67×)"]);
    // Two circles: their labels and their sizes in the same proportion.
    expect(check("O = (0, 0)", "P = (8, 0)", "circle O radius 3", "circle P radius 2", "radius O: 6 cm", "radius P: 4 cm")).toEqual([]);
    expect(check("O = (0, 0)", "P = (8, 0)", "circle O radius 3", "circle P radius 2", "radius O: 3 cm", "radius P: 4 cm")).toHaveLength(1);
  });

  it("finds nothing to check in a solid: its dimensions are drawn from its own numbers", () => {
    expect(check("box 5 by 3 by 2 cm", "cylinder radius 2 height 5 cm")).toEqual([]);
  });

  it("says at most a handful of things about one figure", () => {
    const sides = ["A B", "B C", "C D", "D A"].map((s, i) => `side ${s}: ${i + 1} cm`);
    expect(check(...TRAPEZOID, ...sides, "right angle A B C").length).toBeLessThanOrEqual(8);
  });
});

describe("the figures in a text (GM3)", () => {
  const block = (lines: string[]) => "```geometry\n" + lines.join("\n") + "\n```";

  it("are found by their fence, and checked", () => {
    const text = `Look:\n${block(TRAPEZOID)}\nand\n\`\`\`python\nprint(1)\n\`\`\`\n${block(["A = (0, 0)"])}`;
    expect(geometryBlocks(text)).toHaveLength(2);
    expect(blockProblems(geometryBlocks(text)[0]!)).toEqual([]);
    expect(blockProblems(geometryBlocks(text)[1]!)).toBeNull();
  });

  it("fail a practice problem when one disagrees or can't be drawn; a problem with none or agreeing ones passes", () => {
    expect(figureFault("Find the area of a square of side 4 cm.")).toBeNull();
    expect(figureFault(`Find the area.\n${block([...TRAPEZOID, "side A B: 8 cm", "side D C: 4 cm"])}`)).toBeNull();
    expect(figureFault(`Find the area.\n${block(["title: nothing"])}`)).toBe("its figure can't be drawn");
    expect(figureFault(`Find the area.\n${block([...TRAPEZOID, "side A B: 8 cm", "side D C: 8 cm"])}`)).toBe("its figure isn't drawn as it is labelled: side AB is labelled 8 cm and drawn 2× as long as side DC, labelled 8 cm (it should be 1×)");
  });
});
