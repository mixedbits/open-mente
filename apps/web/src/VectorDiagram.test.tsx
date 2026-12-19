import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { arrow, fieldAt, VectorDiagram } from "./VectorDiagram.tsx";
import { parseVectors } from "./vectors.ts";

const draw = (block: string) => renderToStaticMarkup(<VectorDiagram spec={parseVectors(block)!} />);
const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;
/** How many pieces (moves) the path with this class draws: a field's arrows or a matrix's grid are one path each. */
const pieces = (html: string, cls: string) => [...html.matchAll(new RegExp(`class="${cls}[^"]*" d="([^"]*)"`, "g"))].reduce((n, m) => n + count(m[1]!, /M/g), 0);
/** The words of the key and labels, without the markup that sets names in the math font. */
const words = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\u00a0/g, " ");

const BLOCKS = {
  sum: "title: Adding two vectors\na = (3, 1)\nb = (1, 2) from (3, 1)\na + b = (4, 3) dashed\nangle θ: a, a + b",
  line: "u = (2, 2)\nL = line through (0, 1) along (2, -1)\nP = point (2, 0)",
  matrix: "title: A shear\nmatrix: (1, 1; 0, 1)",
  field: "title: A rotation field\nfield: (-y, x)",
  cross: "title: A cross product\nu = (2, 0, 0)\nv = (0, 2, 0)\nu × v = (0, 0, 4) dashed\nangle: u, v",
  plane: "n = (1, 1, 1)\nΠ = plane normal (1, 1, 1) through (0, 0, 2)\nline through (0, 0, 0) along (1, 1, 1)",
  field3: "field: (-y, x, 0.5)",
};

describe("drawing vectors (X2)", () => {
  it("draws arrows, names and a key in the plane, with an angle's arc", () => {
    const html = draw(BLOCKS.sum);
    // Three arrows and the two axes.
    expect(count(html, /class="shaft/g)).toBe(5);
    expect(html).toContain('class="shaft dashed"');
    expect(html).toContain("<strong>Adding two vectors</strong>");
    expect(words(html)).toContain("b = (1, 2), from (3, 1)");
    expect(count(html, /class="arc"/g)).toBe(1);
    expect(words(html)).toMatch(/θ = 18\.43° between a and a \+ b/);
    expect(html).not.toContain("Drag the picture");
  });

  it("draws a line, a point, what a matrix does to the grid, and a field", () => {
    expect(words(draw(BLOCKS.line))).toContain("L: through (0, 1) along (2, -1)");
    expect(count(draw(BLOCKS.line), /<circle class="dot/g)).toBe(1);
    const sheared = draw(BLOCKS.matrix);
    expect(pieces(sheared, "grid-moved")).toBeGreaterThan(10);
    expect(words(sheared)).toContain("(1, 0) goes to (1, 0), (0, 1) to (1, 1)");
    const field = draw(BLOCKS.field);
    expect(pieces(field, "field")).toBeGreaterThan(20);
    // A field's formulas are a model's: plain arithmetic in x, y, z is worked out, anything else is not a field.
    expect(fieldAt(["-y", "x"], 2)!([1, 2])).toEqual([-2, 1]);
    expect(fieldAt(["x*y", "sin(x)", "z^2"], 3)!([2, 3, 4])).toEqual([6, Math.sin(2), 16]);
    expect(fieldAt(["alert(1)", "x"], 2)).toBeNull();
    expect(fieldAt(["zeros(100000000)*0 + x", "y"], 2)).toBeNull();
    expect(draw("a = (1, 2)\nfield: (alert(1), x)")).not.toContain('class="field"');
  });

  it("draws in space, turnable: axes, the floor, shadows, a plane, an arc, a field", () => {
    const cross = draw(BLOCKS.cross);
    expect(cross).toContain('class="turnable"');
    expect(cross).toContain("Drag the picture to turn it.");
    // Three arrows and the three axes.
    expect(count(cross, /class="shaft/g)).toBe(6);
    expect(words(cross)).toMatch(/angle = 90° between u and v/);
    const plane = draw(BLOCKS.plane);
    expect(count(plane, /class="patch plane/g)).toBe(1);
    expect(words(plane)).toContain("Π: normal (1, 1, 1) through (0, 0, 2)");
    expect(pieces(draw(BLOCKS.field3), "field")).toBeGreaterThan(20);
  });

  it("looks like a textbook figure: heads end at the tip, names over the lines with a halo, the theme's colours", () => {
    // The head's tip is exactly the arrow's end, and the shaft stops inside the head (its round cap included).
    const a = arrow(10, 20, 110, 20, 11)!;
    expect(a.head.startsWith("M110 20L")).toBe(true);
    expect(a.shaft[2]).toBeCloseTo(110 - 11 * 0.7);
    expect(110 - a.shaft[2] - 1).toBeGreaterThan(0);
    // A short arrow gets a smaller head, and one with no length on the page none.
    expect(arrow(0, 0, 10, 0, 11)!.head.startsWith("M10 0L4 ")).toBe(true);
    expect(arrow(5, 5, 5, 5, 11)).toBeNull();

    const html = draw(BLOCKS.sum);
    const svg = /<svg[\s\S]*?<\/svg>/.exec(html)![0];
    // Every colour comes from the styles (light and dark), none is written into the picture.
    expect(svg).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    expect(html).toContain('class="v0"');
    // The names come last, so each is drawn over every line.
    expect(svg.lastIndexOf('class="shaft')).toBeLessThan(svg.indexOf('class="name'));
    // A right angle is a square corner, with no number on it (the key gives it).
    expect(draw(BLOCKS.cross)).not.toContain('class="angle"');
    // A number at the end of a name is set as a subscript.
    expect(draw("v1 = (1, 2)")).toContain('<tspan class="sub" dy="4">1</tspan>');

    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.vector-diagram svg text \{[^}]*paint-order: stroke; stroke: var\(--surface\)/);
    const dark = /@media \(prefers-color-scheme: dark\) \{\s*\.vector-diagram \{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const k of [0, 1, 2, 3, 4, 5]) expect(dark).toContain(`--v${k}:`);
  });

  it("keeps every name whole on the picture, and the heads of arrows that end at one point apart", () => {
    // Beside an upright arrow at the left edge, a long name would start off the picture.
    const html = draw("w = (4, 0)\nprojection = (0, 3)");
    const [, x] = /<text class="name[^"]*" x="([\d.]+)"[^>]*>projection<\/text>/.exec(html)!;
    expect(Number(x) - "projection".length * 4.5).toBeGreaterThanOrEqual(4);
    // b and a + b end at (4, 3): the later head is ringed, so both read.
    expect(count(draw(BLOCKS.sum), /class="head ringed"/g)).toBe(1);
  });

  it("keeps the numbers on the axes in space unless one sits on an arrow's tip or an axis's head", () => {
    // u ends at x = 2 and v at y = 2, beside their numbers but not on them, so every 2 stays; u × v's head is on
    // z's 4 and y's 4 is on the y axis's own head (the axis comes toward the viewer), so only x keeps its 4.
    const cross = draw(BLOCKS.cross);
    const ticks = (n: string) => count(cross, new RegExp(`class="tick"[^>]*>${n}<`, "g"));
    expect(ticks("2")).toBe(3);
    expect(ticks("4")).toBe(1);
    // A field beside arrows is drawn in the quieter colour, not the first arrow's.
    expect(draw("a = (1, 2)\nfield: (-y, x)")).toContain('<g class="muted"><path class="field');
    expect(draw(BLOCKS.field)).toContain('<g class="v0"><path class="field');
    // A point's name near the right edge is moved in, whole on the picture.
    const [, x] = /<text class="name start[^"]*" x="([\d.]+)"[^>]*>Pfar<\/text>/.exec(draw("a = (-4, 0)\nPfar = point (4, 0)"))!;
    expect(Number(x) + "Pfar".length * 9).toBeLessThanOrEqual(336);
  });

  it("escapes what was written: a name or title is text, never markup", () => {
    const html = draw('title: <script>alert(1)</script>\nx<b>y</b>&"q = (1, 2)\nP" onload="x = point (1, 1)');
    expect(html).not.toMatch(/<script|<b>|" onload=/);
    expect(html).toMatch(/<text class="name[^"]*"[^>]*>x&lt;b&gt;y&lt;\/b&gt;&amp;&quot;q<\/text>/);
    expect(html).toContain("<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong>");
  });
});
