import { describe, expect, it } from "vitest";
import { geometryBlocks } from "../../draw/geometry-blocks.ts";
import { figureProblem } from "./figure.ts";
import { MathItemSchema, type MathItem } from "./items.ts";
import { mathPack } from "./pack.ts";
import type { PackContext } from "../types.ts";

const fence = (statements: string) => "```geometry\n" + statements + "\n```";
const TRAPEZOID = "A = (0, 0)\nB = (8, 0)\nC = (6, 4)\nD = (2, 4)\npolygon A B C D shaded";

const numeric = (prompt: string, answer: string): MathItem =>
  MathItemSchema.parse({ type: "numeric", prompt, answer, check: "Rational(1, 2)*(8 + 4)*4", solution: "Half the sum of the sides times the height.", hints: [], difficulty: 2 });

const choice = (prompt: string, options: string[], values: string[] | null, correct: number): MathItem =>
  MathItemSchema.parse({ type: "choice", prompt, options, values, correct, mistakes: options.map((_, i) => (i === correct ? null : "This is a common slip.")), check: values ? "24" : null, variables: [], solution: "See the figure.", hints: [], difficulty: 1 });

describe("a problem's figure (GM2)", () => {
  it("finds each geometry block in a prompt, and no other fence", () => {
    const prompt = `Find the area.\n\n${fence(TRAPEZOID)}\n\nAnd:\n\n\`\`\`draw\nten-frame 7\n\`\`\``;
    expect(geometryBlocks(prompt)).toEqual([`${TRAPEZOID}\n`]);
    expect(geometryBlocks("No figure here.")).toEqual([]);
  });

  it("keeps a problem whose figure labels only what it gives", () => {
    const given = numeric(`Find the area of the trapezoid.\n\n${fence(`${TRAPEZOID}\nside A B: 8 cm\nside D C: 4 cm\nheight D to A B: 4 cm`)}`, "24");
    expect(figureProblem(given)).toBeNull();
    // The asked-for side named with a letter or a question mark; a longer number that holds the answer's digits.
    const asked = numeric(`Find $x$.\n\n${fence("A = (0, 0)\nB = (3, 0)\nC = (0, 4)\npolygon A B C\nside A B: 3\nside A C: 4\nside B C: x\nright angle B A C")}`, "5");
    expect(figureProblem(asked)).toBeNull();
    expect(figureProblem(numeric(`How long is the rest?\n\n${fence(`${TRAPEZOID}\nside A B: 19 cm\nside D C: ?`)}`, "9"))).toBeNull();
    // A problem with no figure is left alone.
    expect(figureProblem(numeric("What is $2 + 2$?", "4"))).toBeNull();
  });

  it("drops a problem whose figure shows the answer, however it is written", () => {
    const leaks = [
      numeric(`Find the hypotenuse.\n\n${fence("A = (0, 0)\nB = (3, 0)\nC = (0, 4)\npolygon A B C\nside A B: 3\nside A C: 4\nside B C: 5")}`, "5"),
      numeric(`Find the area.\n\n${fence(`${TRAPEZOID}\nside A B: 8 cm\ntext (3, 2): A = 24 cm²`)}`, "24"),
      numeric(`Find the area.\n\n${fence(`title: Area 24.0 cm²\n${TRAPEZOID}`)}`, "24"),
      numeric(`Find angle $C$.\n\n${fence("A = (0, 0)\nB = (6, 0)\nC = (2, 4)\npolygon A B C\nangle A B C: 45°\nangle B C A: 63°")}`, "63"),
      numeric(`Find the volume.\n\n${fence("cylinder radius 2 height 5 cm\ntext (0, 0): V = 20π cm³")}`, "20*pi"),
      numeric(`What fraction is shaded?\n\n${fence("A = (0, 0)\nB = (4, 0)\nC = (4, 4)\nD = (0, 4)\npolygon A B C D\ntext (2, 2): 3/4 shaded")}`, "3/4"),
      numeric(`Find the diagonal.\n\n${fence("A = (0, 0)\nB = (2, 0)\nC = (2, 2)\npolygon A B C\nside A C: 2√2")}`, "2*sqrt(2)"),
      numeric(`How far below?\n\n${fence("A = (0, 0)\nB = (0, 2)\nsegment A B\nside A B: −2 m")}`, "-2"),
      // A solid's dimension is a label too.
      numeric(`Find the height of the box.\n\n${fence("box 5 by 3 by 2 cm")}`, "2"),
    ];
    for (const item of leaks) expect(figureProblem(item) ?? "kept", item.prompt).toMatch(/gives the answer away/);
  });

  it("drops a multiple-choice problem whose figure shows the correct option or its value", () => {
    const options = ["$24$ cm²", "$32$ cm²", "$48$ cm²", "$12$ cm²"];
    const values = ["24", "32", "48", "12"];
    const figure = (label: string) => `Which is the area?\n\n${fence(`${TRAPEZOID}\nside A B: 8 cm\ntext (3, 2): ${label}`)}`;
    expect(figureProblem(choice(figure("24 cm²"), options, values, 0))).toMatch(/gives the answer away/);
    // A wrong option in the figure gives nothing away.
    expect(figureProblem(choice(figure("48 cm²"), options, values, 0))).toBeNull();
    // Options that are statements: the correct one's words.
    const kinds = ["Isosceles", "Scalene", "Equilateral", "Right"];
    expect(figureProblem(choice(`What kind of triangle?\n\n${fence("A = (0, 0)\nB = (4, 0)\nC = (2, 3)\npolygon A B C\ntext (2, 1): isosceles")}`, kinds, null, 0))).toMatch(/gives the answer away/);
  });

  it("drops a problem whose figure can't be drawn: its words point at a figure that wouldn't be there", () => {
    const broken = numeric(`Find the area of the shape.\n\n${fence("draw a nice trapezoid please\n<script>alert(1)</script>")}`, "24");
    expect(figureProblem(broken)).toBe("the figure in the problem can't be drawn");
  });

  it("is checked with the rest of the math pack's proof: the problem is dropped before SymPy is asked", async () => {
    const asked: unknown[] = [];
    const call = async (...args: unknown[]) => {
      asked.push(args);
      return { ok: true, reason: null };
    };
    const ctx = { verifier: { call } } as unknown as PackContext;
    const leak = numeric(`Find the area.\n\n${fence(`${TRAPEZOID}\ntext (3, 2): 24 cm²`)}`, "24");
    expect(await mathPack.verify(leak, ctx)).toEqual({ reason: 'the figure gives the answer away ("24 cm²")' });
    expect(asked).toEqual([]);
    const fine = numeric(`Find the area.\n\n${fence(`${TRAPEZOID}\nside A B: 8 cm`)}`, "24");
    expect(await mathPack.verify(fine, ctx)).toEqual({ item: fine });
    expect(asked).toHaveLength(1);
  });
});
