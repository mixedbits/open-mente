import { describe, expect, it } from "vitest";
import { readMarkdown } from "../worksheet/markdown.ts";
import { geometryIn, geometryToMove, parseGeometry } from "./geometry.ts";

const near = (p: [number, number] | undefined, q: [number, number]) => {
  expect(p).toBeDefined();
  expect(p![0]).toBeCloseTo(q[0], 6);
  expect(p![1]).toBeCloseTo(q[1], 6);
};

describe("geometry figures made by code (GM1)", () => {
  it("reads points given and constructed, as a textbook builds a figure", () => {
    const fig = parseGeometry(
      [
        "A = (0, 0)",
        "B = (6, 0)",
        "C = (0, 8)",
        "polygon A B C",
        "M = midpoint B C",
        "F = foot A on B C",
        "G = centroid A B C",
        "O = circumcenter A B C",
        "I = incenter A B C",
        "H = orthocenter A B C",
        "A' = reflect A over B C",
        "B' = rotate B about A by 90°",
        "C' = translate C by (1, -2)",
        "D = dilate B from A by 0.5",
        "P = intersection A M and B C",
        "Q = along A B at 0.25",
        "circle A radius 5",
        "R = on circle A at 90°",
        "S = intersection A B and circle A",
        "T = intersection A B and circle A 2",
      ].join("\n"),
    )!;
    const p = (n: string) => fig.points.get(n);
    near(p("M"), [3, 4]);
    // The foot of the right angle's height on the hypotenuse of a 6-8-10 triangle: 3.6 from B along BC.
    near(p("F"), [3.84, 2.88]);
    near(p("G"), [2, 8 / 3]);
    // A right triangle's circumcentre is the hypotenuse's midpoint, its orthocentre the right angle's vertex, its inradius 2.
    near(p("O"), [3, 4]);
    near(p("H"), [0, 0]);
    near(p("I"), [2, 2]);
    near(p("A'"), [7.68, 5.76]);
    near(p("B'"), [0, 6]);
    near(p("C'"), [1, 6]);
    near(p("D"), [3, 0]);
    near(p("P"), [3, 4]);
    near(p("Q"), [1.5, 0]);
    near(p("R"), [0, 5]);
    near(p("S"), [-5, 0]);
    near(p("T"), [5, 0]);
  });

  it("draws plane figures, their marks and their solids, and says what it shows", () => {
    const d = geometryIn(
      [
        "title: Area of a trapezoid",
        "A = (0, 0)",
        "B = (8, 0)",
        "C = (6, 4)",
        "D = (2, 4)",
        "polygon A B C D shaded",
        "side A B: 8 cm",
        "height D to A B: 4 cm",
        "angle D A B: 63°",
        "right angle A B C",
        "equal A D, B C",
        "parallel A B, D C",
        "cylinder radius 2 height 5 cm",
      ].join("\n"),
    )!;
    expect(d.svg.startsWith("<svg ")).toBe(true);
    expect(d.svg).toContain(">8 cm<");
    expect(d.svg).toContain(">4 cm<");
    expect(d.svg).toContain(">63°<");
    expect(d.svg).toContain(">Area of a trapezoid<");
    expect(d.alt).toContain("Area of a trapezoid: a quadrilateral ABCD, shaded");
    expect(d.alt).toContain("AB = 8 cm");
    expect(d.alt).toContain("A cylinder with radius 2 cm and height 5 cm");
    expect(d.width).toBeGreaterThan(400);
  });

  it("reads circles, conics, lines, axes and the Poincaré disk", () => {
    const fig = parseGeometry(
      [
        "axes",
        "grid",
        "O = (0, 0)",
        "A = (3, 0)",
        "B = (0, 3)",
        "circle O through A",
        "circle through A B O",
        "tangent to circle O at A",
        "arc O from A to B: 90°",
        "sector O radius 2 from 0° to 45°: 45°",
        "radius O at 45°: r",
        "diameter O: 6",
        "ellipse O radii 4 2 rotated 30° dashed",
        "hyperbola O radii 2 1",
        "parabola vertex O a -0.5",
        "line A B",
        "ray O A",
        "bisector A O B",
        "perpendicular bisector A B",
        "perpendicular to O A through B",
        "parallel to O A through B",
        "regular 5 centre O radius 1 named P Q R S T",
        "P1 = (0.2, 0.1)",
        "P2 = (-0.4, 0.5)",
        "geodesic P1 P2",
        "geodesic line P1 P2",
        "text (1, 1): A = πr²",
      ].join("\n"),
    )!;
    expect(fig.axes && fig.grid && fig.disk).toBe(true);
    expect(fig.items.map((it) => it.kind)).toEqual([
      "circle", "circle", "line", "arc", "sector", "radius", "radius", "conic", "conic", "parabola", "line", "ray", "ray", "line", "line", "line", "polygon", "geodesic", "geodesic", "text",
    ]);
    // A regular polygon's named vertices are points of the figure, on its circle.
    for (const n of ["P", "Q", "R", "S", "T"]) expect(Math.hypot(...fig.points.get(n)!)).toBeCloseTo(1, 6);
    const d = geometryIn(["poincare disk", "A = (-0.5, 0.2)", "B = (0.6, 0.3)", "C = (0.1, -0.7)", "geodesic A B", "geodesic B C", "geodesic C A"].join("\n"))!;
    expect(d.alt).toContain("the Poincaré disk");
    expect(d.alt).toContain("the hyperbolic segment through A and B");
  });

  it("draws solids from numbers or letters, and nets", () => {
    const fig = parseGeometry(["box 5 by 3 by 2 cm", "cube a", "pyramid base 4 height 5 m"].join("\n"))!;
    expect(fig.solids).toEqual([
      { kind: "box", l: { value: 5, label: "5 cm" }, w: { value: 3, label: "3 cm" }, h: { value: 2, label: "2 cm" }, cube: false },
      { kind: "box", l: { value: null, label: "a" }, w: { value: null, label: "a" }, h: { value: null, label: "a" }, cube: true },
      { kind: "pyramid", b: { value: 4, label: "4 m" }, h: { value: 5, label: "5 m" } },
    ]);
    for (const line of ["cone radius r height h", "frustum radii 3 2 height 4 cm", "sphere radius 3 cm", "hemisphere radius 3", "prism base 4 height 3 length 6 cm", "tetrahedron 3 cm", "octahedron 2", "net cube 2 cm", "net box 4 by 3 by 2 cm"]) {
      const d = geometryIn(line);
      expect(d, line).not.toBeNull();
      expect(d!.svg).not.toContain("NaN");
    }
    // Hidden edges are dashed: a box shows three of its twelve as hidden.
    expect(geometryIn("box 5 by 3 by 2")!.svg.match(/<line [^>]*class="c"/g)).toHaveLength(3);
    // Up to three solids a figure.
    expect(parseGeometry(["cube 1", "cube 2", "cube 3", "cube 4"].join("\n"))!.solids).toHaveLength(3);
  });

  it("leaves out what it can't draw, and draws nothing from a block with nothing in it", () => {
    for (const block of ["", "title: Nothing", "polygon A B C", "A = (0, 0)\nB = (1, 1)\npolygon A B", "circle O radius 3", "box 5 by 3", "cube -2", "sphere 3", "A = (0, 0)\nB = (0, 0)\nline A B"]) {
      expect(geometryIn(block), block).toBeNull();
    }
    // A line it can't read is left out; the rest is drawn.
    const fig = parseGeometry(["A = (0, 0)", "B = (4, 0)", "C = (0, 3)", "polygon A B C", "polygon A B Z", "draw a nice picture", "A = (1e9, 0)", "B = (99999, 0)", "segment A B"].join("\n"))!;
    expect(fig.items.map((it) => it.kind)).toEqual(["polygon", "segment"]);
    expect(fig.points.get("A")).toEqual([0, 0]);
    // Lines that meet nowhere make no point.
    expect(parseGeometry(["A = (0, 0)", "B = (1, 0)", "C = (0, 1)", "D = (1, 1)", "P = intersection A B and C D", "segment A P"].join("\n"))).toBeNull();
  });

  it("keeps what a model wrote out of the picture but short, plain labels", () => {
    const d = geometryIn(
      [
        "title: <script>alert(1)</script>",
        "A = (0, 0)",
        "B = (4, 0)",
        "C = (0, 3)",
        "polygon A B C",
        'side A B: </text><script>alert(1)</script>',
        'side B C: " onload="alert(1)',
        "side A C: a label far too long to be a label",
        "angle B A C: 90°",
        "text (1, 1): x < y & y > z",
      ].join("\n"),
    )!;
    expect(d.svg).not.toMatch(/<script|onload|alert/);
    expect(d.svg).toContain(">90°<");
    expect(d.svg).not.toContain("far too long");
    // Everything the SVG holds is elements this module writes.
    const tags = new Set([...d.svg.matchAll(/<([a-z]+)/g)].map((m) => m[1]));
    expect([...tags].every((t) => ["svg", "style", "rect", "g", "line", "path", "circle", "ellipse", "text"].includes(t!))).toBe(true);
  });

  it("draws in the shared look: a halo on screen, dark colours for a dark page, boxes on paper (GM5)", () => {
    const block = ["title: The triangle's angles", "A = (0, 0)", "B = (4, 0)", "C = (0, 3)", "polygon A B C shaded", "right angle B A C", "angle A B C: 37°", "side A B: 4 cm"].join("\n");
    const screen = geometryIn(block)!.svg;
    const style = /<style>([\s\S]*?)<\/style>/.exec(screen)![1]!;
    // Labels read over lines by a halo of the paper's colour, not on boxes.
    expect(style).toContain("paint-order:stroke");
    expect(screen).not.toContain('class="hb"');
    // A dark page gets light ink on the dark surface; never pure black or white ink.
    expect(style).toMatch(/@media \(prefers-color-scheme:dark\)\{svg\{[^}]*#f1ece4[^}]*#1b1814|@media \(prefers-color-scheme:dark\)\{svg\{[^}]*#1b1814[^}]*#f1ece4/);
    expect(screen).not.toMatch(/#000\b|#000000|black/);
    // Points are named in italic serif letters; the right angle is a small square, filled lightly as an angle is.
    expect(screen).toMatch(/<text [^>]*class="n">A<\/text>/);
    expect(style).toMatch(/\.n\{[^}]*font-style:italic/);
    expect(screen).toMatch(/<path d="M\S+ \S+ L\S+ \S+ L\S+ \S+ L\S+ \S+ Z" class="af"\/><path d="M\S+ \S+ L\S+ \S+ L\S+ \S+" class="a"\/>/);
    // Text is escaped as it was.
    expect(screen).toContain(">The triangle&#39;s angles<");
    // On paper: the light look in plain colours (a PDF reads no variables, @media or paint-order), labels on boxes.
    const paper = geometryIn(block, { print: true })!.svg;
    expect(paper).not.toMatch(/var\(|@media|paint-order/);
    expect(paper).toContain("#1f1a12");
    expect(paper.match(/class="hb"/g)!.length).toBe(paper.match(/<text /g)!.length - 1);
    expect(paper).toContain(">The triangle&#39;s angles<");
  });

  it("sets names and measures where they read: outside, clear of the lines, further off a handle (GM5)", () => {
    type Xy = [number, number];
    const dots = (svg: string) => [...svg.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="[\d.]+" class="p"\/>/g)].map((m): Xy => [Number(m[1]), Number(m[2])]);
    // A text's middle, from its baseline.
    const textAt = (svg: string, s: string): Xy => {
      const m = new RegExp(`<text x="([-\\d.]+)" y="([-\\d.]+)"[^>]*>${s}</text>`).exec(svg)!;
      const size = /class="n"/.test(m[0]) ? 17 : 13;
      return [Number(m[1]), Number(m[2]) - size * 0.36];
    };
    const off = (p: Xy, a: Xy, b: Xy) => {
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
    };
    // A right angle's vertex: its name in the widest opening, down and to the left, outside the triangle.
    const right = geometryIn("A = (0, 0)\nB = (4, 0)\nC = (0, 3)\npolygon A B C")!.svg;
    const [a] = dots(right);
    const name = textAt(right, "A");
    expect(name[0]).toBeLessThan(a![0]);
    expect(name[1]).toBeGreaterThan(a![1]);
    // A point beside a line: its name is turned off it.
    const crowded = geometryIn("B = (0, 0)\nA = (5, 0)\nC = (3, 4)\nray B A\nray B C\nP = (2, 3)\nperpendicular to B A through P dashed")!.svg;
    const [b, , c, p] = dots(crowded);
    expect(off(textAt(crowded, "P"), b!, c!)).toBeGreaterThan(8);
    expect(off(textAt(crowded, "P"), p!, [p![0], p![1] + 100])).toBeGreaterThan(5);
    // An angle's measure is kept off a line through the angle (here the median AM).
    const median = ["A = (0, 0)", "B = (6, 0)", "C = (2, 4)", "polygon A B C", "M = midpoint B C", "segment A M", "angle B A C: 63°"].join("\n");
    const still = geometryIn(median)!.svg;
    const [pa, , , pm] = dots(still);
    expect(off(textAt(still, "63°"), pa!, pm!)).toBeGreaterThan(10);
    // With handles over the points, their names are further off.
    const moving = geometryToMove(median).drawing!.svg;
    const gapOf = (svg: string) => Math.hypot(textAt(svg, "C")[0] - dots(svg)[2]![0], textAt(svg, "C")[1] - dots(svg)[2]![1]);
    expect(gapOf(moving)).toBeGreaterThan(gapOf(still) + 2);
    // A long title fits its picture.
    const title = "A".repeat(80);
    expect(geometryIn(`title: ${title}\nA = (0, 0)\nB = (1, 0)\nsegment A B`)!.width).toBeGreaterThanOrEqual(24 + 80 * 15 * 0.62);
  });

  it("draws degenerate figures without NaN: angles of 0° and 180°, points in one place (GM5)", () => {
    const blocks = [
      // An angle of 0° (both sides the same way) and one of 180° (a straight line), with their measures.
      "A = (0, 0)\nB = (4, 0)\nC = (2, 0)\nsegment A B\nangle B A C: 0°\nangle A C B: 180°\nright angle A C B",
      // Points in one place: a side, a height, an angle and names on top of each other.
      "A = (1, 1)\nB = (1, 1)\nC = (3, 2)\npolygon A B C shaded\nside A B: 0\nheight C to A B: 2\nangle A B C: 45°\nequal A B, B C",
      // A radius and a sector of nothing, and a sector of a whole turn.
      "O = (0, 0)\ncircle O radius 2\nradius O at 30°: 2 m\nsector O radius 2 from 10° to 10°: none\nsector O radius 1 from 0° to 360°",
    ];
    for (const block of blocks) {
      const d = geometryIn(block)!;
      expect(d.svg).not.toContain("NaN");
      expect(d.alt).not.toContain("NaN");
      expect(geometryIn(block, { print: true })!.svg).not.toContain("NaN");
    }
  });

  it("keeps names and measures clear of axes, arcs, conics and earlier labels (GM5)", () => {
    type Xy = [number, number];
    const textAt = (svg: string, s: string): Xy => {
      const m = new RegExp(`<text x="([-\\d.]+)" y="([-\\d.]+)"[^>]*>${s}</text>`).exec(svg)!;
      const size = /class="n"/.test(m[0]) ? 17 : 13;
      return [Number(m[1]), Number(m[2]) - size * 0.36];
    };
    const dotOf = (svg: string, i: number): Xy => {
      const m = [...svg.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="[\d.]+" class="p"\/>/g)][i]!;
      return [Number(m[1]), Number(m[2])];
    };
    // A point on the x-axis: its name off the axis.
    const onAxis = geometryIn("A = (2, 0)\nB = (-1, 3)\nsegment A B\naxes")!.svg;
    expect(Math.abs(textAt(onAxis, "A")[1] - dotOf(onAxis, 0)[1])).toBeGreaterThan(8);
    // A point on an arc: its name off the arc.
    const onArc = geometryIn("O = (0, 0)\nA = (3, 0)\nB = (0, 3)\narc O from A to B\nP = (2.1213, 2.1213)")!.svg;
    const [o, a, p] = [dotOf(onArc, 0), dotOf(onArc, 1), dotOf(onArc, 3)];
    const radius = Math.hypot(a[0] - o[0], a[1] - o[1]);
    const name = textAt(onArc, "P");
    expect(Math.abs(Math.hypot(name[0] - o[0], name[1] - o[1]) - radius)).toBeGreaterThan(6);
    expect(Math.hypot(p[0] - o[0], p[1] - o[1])).toBeCloseTo(radius, 0);
    // A parabola's vertex: its name below it, where the curve isn't (it opens up).
    const vertex = geometryIn("V = (0, 0)\nparabola vertex V a 0.5")!.svg;
    expect(textAt(vertex, "V")[1]).toBeGreaterThan(dotOf(vertex, 0)[1] + 6);
    // A midpoint's name keeps off its side's length, placed before it.
    const middle = geometryIn("A = (0, 0)\nB = (6, 0)\nC = (3, 4)\npolygon A B C\nside A B: 6 cm\nM = midpoint A B")!.svg;
    const [m, length] = [textAt(middle, "M"), textAt(middle, "6 cm")];
    expect(Math.hypot(m[0] - length[0], m[1] - length[1])).toBeGreaterThan(14);
    // A radius's length goes on bare paper, not in the shaded sector beside it.
    const sector = geometryIn("O = (0, 0)\nsector O radius 4 from 20° to 110°\ncircle O radius 4 dashed\nradius O at 20°: 4 m")!.svg;
    const at = textAt(sector, "4 m");
    const centre = dotOf(sector, 0);
    const turn = (Math.atan2(centre[1] - at[1], at[0] - centre[0]) * 180) / Math.PI;
    expect(turn).toBeLessThan(20);
  });

  it("is drawn on a worksheet, and a block it can't draw is shown as written", () => {
    const blocks = readMarkdown("Find the area.\n\n```geometry\nA = (0, 0)\nB = (4, 0)\nC = (0, 3)\npolygon A B C\nside A B: 4 cm\n```\n\n```geometry\nnothing here\n```", () => null);
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "drawing", "code"]);
  });

  it("reads a long line of spaces at once, and leaves it out (review of GM1)", () => {
    const started = performance.now();
    for (const line of [`A = (${" ".repeat(3000)}x`, `A = (1,${" ".repeat(3000)}`, `text (${" ".repeat(3000)}x: a`, `A ${" ".repeat(3000)}= (1, 2)`]) expect(geometryIn(`B = (0, 0)\nC = (1, 0)\n${line}\nsegment B C`)).not.toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("plots points on axes alone, draws a whole-turn sector, and keeps a small figure's size (review of GM1)", () => {
    expect(geometryIn("A = (2, 3)\nB = (-1, 4)\naxes")).not.toBeNull();
    expect(geometryIn("A = (2, 3)")).toBeNull();
    expect(geometryIn("O = (0, 0)\nsector O radius 3 from 0° to 360°")!.svg).toContain("<circle");
    const small = (extra: string) => geometryIn(`A = (0, 0)\nB = (0.3, 0)\nC = (0, 0.3)\npolygon A B C${extra}`)!.width;
    expect(small("\nbisector B A C")).toBe(small(""));
    // A point moved out of the disk after its hyperbolic line was read: the line isn't drawn.
    expect(geometryIn("A = (0.5, 0)\nB = (0, 0.5)\ngeodesic line A B\nA = (5, 5)")!.alt).not.toContain("NaN");
  });

  it("bisects a straight angle across its arms, draws a nearly whole sector, and drops a line the block cut through (second review of GM1)", () => {
    const straight = parseGeometry("A = (-2, 0)\nB = (0, 0)\nC = (2, 0)\nbisector A B C")!;
    const helper = [...straight.points.entries()].find(([name]) => name.startsWith("_bis"))![1];
    expect(Math.abs(helper[0])).toBeLessThan(1e-9);
    expect(Math.abs(helper[1])).toBeCloseTo(2, 6);
    expect(geometryIn("O = (0, 0)\nsector O radius 3 from 0° to 359.99°")!.svg).toContain("<circle");
    const filler = Array.from({ length: 29 }, () => `text (0, 0): ${"a".repeat(186)}`).join("\n");
    const cut = `O = (0, 0)\n${filler}\n${"x".repeat(171)}\ncircle O radius 30`;
    expect(cut.length).toBeGreaterThan(6000);
    expect(parseGeometry(cut)?.items.some((it) => it.kind === "circle") ?? false).toBe(false);
  });
});
