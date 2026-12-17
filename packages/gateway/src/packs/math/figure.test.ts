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

  it("compares numbers by value, however the answer and the label write them", () => {
    const square = "A = (0, 0)\nB = (4, 0)\nC = (4, 4)\nD = (0, 4)\npolygon A B C D";
    const shown = (label: string) => `What is it?\n\n${fence(`${square}\ntext (2, 2): ${label}`)}`;
    const same: [string, string][] = [
      ["1/2", "0.5 m"],
      ["15/2", "7.5 cm"],
      ["0.5", "1/2 m"],
      ["0.5", ".5 m"],
      ["3/4", "¾ shaded"],
      ["2.5", "2,5 cm"],
    ];
    for (const [answer, label] of same) expect(figureProblem(numeric(shown(label), answer)) ?? "kept", `${answer} in ${label}`).toMatch(/gives the answer away/);
    // A number inside a longer one is a different number: kept.
    const other: [string, string][] = [
      ["2", "4√2"],
      ["2", "scale 1/2"],
      ["3", "π/3"],
      ["2", "-2"],
      ["5", "2,5 cm"],
    ];
    for (const [answer, label] of other) expect(figureProblem(numeric(shown(label), answer)), `${answer} in ${label}`).toBeNull();
    // A title's figure number is not a value it gives.
    expect(figureProblem(numeric(`What is it?\n\n${fence(`title: Figure 1\n${square}`)}`, "1"))).toBeNull();
  });

  it("finds π, a point's coordinates and a multiple of π with its unit, and reads LaTeX options", () => {
    const circle = "O = (0, 0)\ncircle O radius 2";
    expect(figureProblem(numeric(`Find the ratio.\n\n${fence(`${circle}\ntext (0, 1): π`)}`, "pi"))).toMatch(/gives the answer away/);
    expect(figureProblem(numeric(`Find the midpoint.\n\n${fence("A = (0, 0)\nB = (8, 4)\nsegment A B\ntext (4, 2): M(4, 2)")}`, "(4, 2)"))).toMatch(/gives the answer away/);
    expect(figureProblem(numeric(`Find the area.\n\n${fence(`${circle}\ntext (0, 1): 4 π cm²`)}`, "4*pi"))).toMatch(/gives the answer away/);
    // A different multiple of π, or π over something, is kept.
    expect(figureProblem(numeric(`Find the area.\n\n${fence(`${circle}\ntext (0, 1): 14 π cm²`)}`, "4*pi"))).toBeNull();
    expect(figureProblem(numeric(`Find the angle.\n\n${fence(`${circle}\ntext (0, 1): π/3`)}`, "pi"))).toBeNull();
    const half = choice(`Which fraction is shaded?\n\n${fence(`${circle}\ntext (0, 1): 1/2`)}`, ["$\\frac{1}{2}$", "$\\frac{1}{3}$", "$\\frac{1}{4}$", "$\\frac{2}{3}$"], null, 0);
    expect(figureProblem(half)).toMatch(/gives the answer away/);
  });

  it("keeps a problem whose given value equals the answer when the figure marks the unknown", () => {
    const kept = [
      // An isosceles triangle: one base angle given, the other asked for.
      numeric(`Find $x$.\n\n${fence("A = (0, 0)\nB = (6, 0)\nC = (3, 3.6)\npolygon A B C\nequal C A, C B\nangle C A B: 50°\nangle A B C: x")}`, "50"),
      // Equal sides: one given, its equal asked for.
      numeric(`Find $x$.\n\n${fence("A = (0, 0)\nB = (6, 0)\nC = (3, 4)\npolygon A B C\nequal C A, C B\nside C A: 5 cm\nside C B: x")}`, "5"),
      // An equilateral triangle's angles.
      numeric(`Find the marked angle.\n\n${fence("A = (0, 0)\nB = (4, 0)\nC = (2, 3.46)\npolygon A B C\nequal A B, B C, C A\nangle C A B: 60°\nangle A B C: ?")}`, "60"),
      // Vertical angles.
      numeric(`Find $θ$.\n\n${fence("A = (-3, -1)\nB = (3, 1)\nC = (-3, 1)\nD = (3, -1)\nO = (0, 0)\nsegment A B\nsegment C D\nangle C O A: 37°\nangle D O B: θ")}`, "37"),
      // Radii of one circle.
      numeric(`Find $r$.\n\n${fence("O = (0, 0)\nA = (3, 0)\nB = (0, 3)\ncircle O radius 3\nsegment O A\nsegment O B\nside O A: 3 cm\nside O B: r")}`, "3"),
    ];
    for (const item of kept) expect(figureProblem(item), item.prompt).toBeNull();
    // Still dropped when what the figure says outright holds the answer.
    const said = numeric(`Find $x$.\n\n${fence("A = (0, 0)\nB = (6, 0)\nC = (3, 3.6)\npolygon A B C\nangle C A B: 50°\nangle A B C: x\ntext (3, 1): x = 50°")}`, "50");
    expect(figureProblem(said)).toMatch(/gives the answer away/);
    // With no unknown marked, the same equal value is dropped: the figure may be showing the answer.
    const unmarked = numeric(`Find the other base angle.\n\n${fence("A = (0, 0)\nB = (6, 0)\nC = (3, 3.6)\npolygon A B C\nangle C A B: 50°\nangle A B C: 50°")}`, "50");
    expect(figureProblem(unmarked)).toMatch(/gives the answer away/);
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

describe("a problem's figure agrees with what it states (GM3)", () => {
  const RECTANGLE = "A = (0, 0)\nB = (8, 0)\nC = (8, 4)\nD = (0, 4)\npolygon A B C D\nside A B: 8 cm";

  it("drops a problem whose figure isn't drawn as it is labelled, and keeps one that is", () => {
    const wrong = numeric(`Find the area of the rectangle.\n\n${fence(`${RECTANGLE}\nside B C: 2 cm`)}`, "16");
    expect(figureProblem(wrong)).toBe("the figure isn't drawn as it is labelled: side AB is labelled 8 cm and drawn 2× as long as side BC, labelled 2 cm (it should be 4×)");
    const right = numeric(`Find the area of the rectangle.\n\n${fence(`${RECTANGLE}\nside B C: 4 cm`)}`, "32");
    expect(figureProblem(right)).toBeNull();
  });

  it("is looked at after the answer: a figure that gives the answer away says so first", () => {
    const both = numeric(`Find the width.\n\n${fence(`${RECTANGLE}\nside B C: 2 cm`)}`, "2");
    expect(figureProblem(both)).toBe('the figure gives the answer away ("2 cm")');
  });

  it("drops the problem in the math pack's proof, before SymPy is asked", async () => {
    const asked: unknown[] = [];
    const call = async (...args: unknown[]) => {
      asked.push(args);
      return { ok: true, reason: null };
    };
    const ctx = { verifier: { call } } as unknown as PackContext;
    const wrong = numeric(`Find the area of the rectangle.\n\n${fence(`${RECTANGLE}\nside B C: 2 cm`)}`, "16");
    expect(await mathPack.verify(wrong, ctx)).toEqual({ reason: expect.stringContaining("the figure isn't drawn as it is labelled") });
    expect(asked).toEqual([]);
  });
});
