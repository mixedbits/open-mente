import { describe, expect, it } from "vitest";
import { FIGURES_MAX, phoneFigures } from "./figures.ts";

const fence = (n: number) => "```geometry\n" + `A = (0, 0)\nB = (${n}, 0)\nC = (0, 3)\npolygon A B C\nside A B: ${n} cm` + "\n```";

describe("a question's figures for the phone (GM2)", () => {
  it("sends at most three, each block once", () => {
    const prompt = [1, 2, 2, 3, 4, 5].map(fence).join("\n\nand\n\n");
    const figures = phoneFigures(prompt);
    expect(figures).toHaveLength(FIGURES_MAX);
    expect(figures.map((f) => f.svg.includes("3 cm"))).toEqual([false, false, true]);
  });

  it("keeps them drawn for the same prompt, so asking again doesn't draw them again", () => {
    const prompt = `Find the area.\n\n${fence(7)}`;
    expect(phoneFigures(prompt)).toBe(phoneFigures(prompt));
    expect(phoneFigures(`${prompt}\n`)).not.toBe(phoneFigures(prompt));
  });
});
