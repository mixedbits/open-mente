import { describe, expect, it } from "vitest";
import { evaluateValue } from "./expr.ts";
import { LIMITS, read, SKETCH_HELP, still } from "./index.ts";
import type { Item, Pt, Scene } from "./types.ts";

const value = (text: string, vars = new Map<string, number | string | Pt>()) => evaluateValue(text, vars);

const closeTo = (got: unknown, want: Pt | number) => {
  if (typeof want === "number") return expect(got as number).toBeCloseTo(want, 6);
  expect(Array.isArray(got)).toBe(true);
  expect((got as Pt)[0]).toBeCloseTo(want[0], 6);
  expect((got as Pt)[1]).toBeCloseTo(want[1], 6);
};

describe("geometry helpers, worked out", () => {
  it("places points and measures", () => {
    closeTo(value("polar((10, 10), 20, 0)"), [30, 10]);
    closeTo(value("polar((10, 10), 20, 90)"), [10, -10]); // 90 is up: y grows down
    closeTo(value("polar((0, 0), 10, 210)"), [-10 * Math.cos(Math.PI / 6), 5]);
    closeTo(value("mid((0, 0), (10, 4))"), [5, 2]);
    closeTo(value("toward((0, 0), (30, 40), 10)"), [6, 8]);
    closeTo(value("dist((0, 0), (30, 40))"), 50);
    closeTo(value("angle((0, 0), (0, -5))"), 90);
    closeTo(value("angle((0, 0), (-5, 5))"), 225);
    closeTo(value("angle((10, 0), (0, 0), (0, 10))"), 90);
    closeTo(value("angle((10, 0), (0, 0), (-10, 0))"), 180);
    closeTo(value("angle((1, 0), (0, 0), polar((0, 0), 1, 300))"), 60); // the smaller way round
  });

  it("makes points as arithmetic's values, and refuses arithmetic on them", () => {
    closeTo(value("(1 + 2, 3 * 2)"), [3, 6]);
    closeTo(value("dist($a, polar($a, 2 * 5, $t))", new Map<string, number | Pt>([["a", [4, 4]], ["t", 33]])), 10);
    expect(value("(1, 2) + 1")).toMatch(/point/);
    expect(value("sin((1, 2))")).toMatch(/point/);
  });

  it("draws perpendiculars, parallels and feet", () => {
    closeTo(value("perp((0, 0), (10, 0), (5, 0), 4)"), [5, -4]); // turned counterclockwise: up the page
    closeTo(value("perp((0, 0), (10, 0), (5, 0), -4)"), [5, 4]);
    closeTo(value("parallel((0, 0), (3, 4), (10, 10), 5)"), [13, 14]);
    closeTo(value("foot((0, 0), (10, 10), (10, 0))"), [5, 5]);
    // The tangent at a point on a circle is the perpendicular to its radius.
    closeTo(value("perp((0, 0), (0, -10), (0, -10), 5)"), [-5, -10]);
  });

  it("finds where lines meet and where they cut circles", () => {
    closeTo(value("meet((0, 0), (10, 10), (0, 10), (10, 0))"), [5, 5]);
    closeTo(value("meet((0, 0), (1, 0), (5, -3), (5, 7))"), [5, 0]); // lines, not segments
    closeTo(value("cut((-20, 0), (20, 0), (0, 0), 10, 1)"), [-10, 0]);
    closeTo(value("cut((-20, 0), (20, 0), (0, 0), 10, 2)"), [10, 0]);
    closeTo(value("cut((20, 0), (-20, 0), (0, 0), 10, 1)"), [10, 0]); // in order from the first point
    closeTo(value("cut((-20, 10), (20, 10), (0, 0), 10, 1)"), [0, 10]); // touching: both are the one point
    closeTo(value("cut((-20, 10), (20, 10), (0, 0), 10, 2)"), [0, 10]);
  });

  it("finds tangents from a point", () => {
    const vars = new Map<string, number | Pt>([["p", [20, 0]], ["c", [0, 0]]]);
    const t1 = value("tangent($p, $c, 10, 1)", vars) as Pt;
    const t2 = value("tangent($p, $c, 10, 2)", vars) as Pt;
    for (const t of [t1, t2]) {
      expect(Math.hypot(t[0], t[1])).toBeCloseTo(10, 6); // on the circle
      expect((t[0] - 20) * t[0] + t[1] * t[1]).toBeCloseTo(0, 6); // at right angles to the radius
    }
    closeTo(t1, [5, -Math.sqrt(75)]);
    closeTo(t2, [5, Math.sqrt(75)]);
    closeTo(value("tangent((0, 10), (0, 0), 10, 1)"), [0, 10]); // a point on the circle touches at itself
  });

  it("says when there is no answer", () => {
    expect(value("meet((0, 0), (10, 0), (0, 5), (10, 5))")).toMatch(/parallel/);
    expect(value("cut((-20, 11), (20, 11), (0, 0), 10, 1)")).toMatch(/misses/);
    expect(value("tangent((1, 1), (0, 0), 10, 1)")).toMatch(/inside/);
    expect(value("tangent((20, 0), (0, 0), 10, 3)")).toMatch(/1 or 2/);
    expect(value("perp((1, 1), (1, 1), (0, 0), 3)")).toMatch(/two different points/);
    expect(value("polar((0, 0), 10)")).toMatch(/polar takes \(point, number, number\)/);
    expect(value("angle(1, 2)")).toMatch(/angle takes/);
    expect(value("dist((0, 0), 5)")).toMatch(/dist takes/);
  });
});

describe("shapes and bonds built from them", () => {
  const only = (scene: Scene, kind: Item["shape"]["kind"]) => scene.items.filter((it) => it.shape.kind === kind);

  it("draws regular shapes by radius or side, level at the bottom, laid out like a rect", () => {
    const hex = read("h = regular 6 side 20 at (50, 50)");
    expect(hex.problems).toEqual([]);
    const pts = (only(hex, "poly")[0]!.shape as { pts: Pt[] }).pts;
    expect(pts.length).toBe(6);
    for (let k = 0; k < 6; k++) {
      const a = pts[k]!;
      const b = pts[(k + 1) % 6]!;
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(20, 6);
      expect(Math.hypot(a[0], a[1])).toBeCloseTo(20, 6);
    }
    const tri = only(read("regular 3 10"), "poly")[0]!;
    const [p0, p1] = (tri.shape as { pts: Pt[] }).pts;
    expect(p0![1]).toBeCloseTo(p1![1]!, 6); // the bottom side is level
    const row = read('a = rect "A"\nb = regular 5 12\nrow a b gap 10');
    expect(item(row, "b").x).toBeGreaterThan(item(row, "a").x);
  });

  it("marks an angle at its vertex, the smaller way round, its label outside", () => {
    const scene = read('m = angle (10, 0) (0, 0) (0, -10) 8 "90°"');
    const m = item(scene, "m");
    expect(m.shape).toMatchObject({ kind: "arc", r: 8, from: 0, to: 90 });
    expect([m.x, m.y]).toEqual([0, 0]);
    const wide = item(read("m = angle (0, -10) (5, 5) (10, 5)"), "m").shape as { from: number; to: number };
    expect(wide.from).toBe(0);
    expect(wide.to).toBeCloseTo(108.43, 2);
    expect(still(scene).svg).toContain(">90°</text>");
  });

  it("makes wedge and hash bonds from a line's first point to its second", () => {
    const scene = read("w = line (0, 0) (30, 0) wedge\nh = line (0, 0) (30, 0) hash red");
    const w = item(scene, "w");
    expect(w.shape.kind).toBe("poly");
    expect(w.style.fill).toBe("solid");
    const [tip, left, right] = (w.shape as { pts: Pt[] }).pts;
    expect(tip).toEqual([0, 0]);
    expect(left![0]).toBeCloseTo(30);
    expect(Math.abs(left![1] - right![1])).toBeCloseTo(6.5);
    const h = item(scene, "h");
    expect(h.shape.kind).toBe("path");
    const svg = still(scene).svg;
    expect(svg).toContain('fill-opacity="1"');
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it("keeps a let to its own scope", () => {
    const scene = read(`let $c = (50, 50)
let $r = 20
def spoke $t:
  let $c = (0, 0)
  line $c {polar($c, 10, $t)}
s = spoke 90
repeat $i 1..3:
  let $p = polar($c, $r, $i * 120)
  d$i = dot at $p
e = dot at $c`);
    expect(scene.problems).toEqual([]);
    expect((item(scene, "s._1").shape as { pts: Pt[] }).pts[0]).toEqual([0, 0]);
    expect([item(scene, "e").x, item(scene, "e").y]).toEqual([50, 50]);
    const d3 = item(scene, "d3");
    expect(d3.x).toBeCloseTo(70);
    expect(d3.y).toBeCloseTo(50);
  });

  it("teaches the helpers", () => {
    for (const word of ["polar(", "mid(", "toward(", "dist(", "angle(", "perp(", "parallel(", "foot(", "meet(", "cut(", "tangent(", "let $p", "regular 6", "angle (a)", "wedge", "hash"]) {
      expect(SKETCH_HELP).toContain(word);
    }
  });
});

function item(scene: Scene, name: string): Item {
  const found = scene.items.find((it) => it.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
}

/**
 * The five VSEPR shapes as plain definitions: bonds placed by `polar`, those out of the page as `wedge` and into it
 * as `hash`. Nothing here is special to chemistry.
 */
const VSEPR = `size 400 200
def bond $t: line {polar((0, 0), 8, $t)} {polar((0, 0), 30, $t)}
def front $t: line {polar((0, 0), 8, $t)} {polar((0, 0), 30, $t)} wedge
def back $t: line {polar((0, 0), 8, $t)} {polar((0, 0), 30, $t)} hash
def atom $t $x: circle 6 "$x" small at {polar((0, 0), 37, $t)}
def linear:
  circle 8 "Be"
  bond 0; bond 180; atom 0 "F"; atom 180 "F"
def trigonal:
  circle 8 "B"
  repeat $k 0..2:
    bond {90 + $k * 120}
    atom {90 + $k * 120} "F"
def tetrahedral:
  circle 8 "C"
  let $up = 90
  let $side = $up + 109.5
  let $away = ($up + $side) / 2 + 180
  bond $up; bond $side; front {$away - 20}; back {$away + 20}
  angle {polar((0, 0), 1, $up)} (0, 0) {polar((0, 0), 1, $side)} 14 "109.5°"
def bipyramid:
  circle 8 "P"
  bond 90; bond 270; bond 180; front 330; back 30
def octahedral:
  circle 8 "S"
  bond 90; bond 270; front 210; front 330; back 30; back 150
a = linear at (40, 60)
b = trigonal at (120, 60)
c = tetrahedral at (200, 60)
d = bipyramid at (280, 60)
e = octahedral at (360, 60)`;

/** The direction of each bond of a molecule, from its centre to the bond's far end. */
function bondDirections(scene: Scene, molecule: string): { kind: string; angle: number }[] {
  const out: { kind: string; angle: number }[] = [];
  for (const it of scene.items) {
    if (!it.name.startsWith(`${molecule}.`)) continue;
    const far = farEnd(it);
    if (!far) continue;
    const angle = (Math.atan2(-far[1], far[0]) * 180) / Math.PI;
    out.push({ kind: it.shape.kind, angle: (angle + 360) % 360 });
  }
  return out;
}

function farEnd(it: Item): Pt | undefined {
  const s = it.shape;
  if (s.kind === "line") return s.pts[1];
  if (s.kind === "poly" && s.pts.length === 3) return [(s.pts[1]![0] + s.pts[2]![0]) / 2, (s.pts[1]![1] + s.pts[2]![1]) / 2];
  if (s.kind === "path") {
    const last = s.steps.slice(-2) as { to: Pt }[];
    return [(last[0]!.to[0] + last[1]!.to[0]) / 2, (last[0]!.to[1] + last[1]!.to[1]) / 2];
  }
  return undefined;
}

function between(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

describe("VSEPR shapes as plain definitions", () => {
  const scene = read(VSEPR);
  const angles = (molecule: string, kind?: string) =>
    bondDirections(scene, molecule)
      .filter((b) => !kind || b.kind === kind)
      .map((b) => b.angle);

  it("reads with no problems and draws", () => {
    expect(scene.problems).toEqual([]);
    const { svg } = still(scene);
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect(svg).toContain(">109.5°</text>");
  });

  it("linear: two bonds 180° apart", () => {
    const [a, b] = angles("a");
    expect(between(a!, b!)).toBeCloseTo(180, 1);
  });

  it("trigonal planar: three bonds 120° apart", () => {
    const list = angles("b");
    expect(list.length).toBe(3);
    for (let k = 0; k < 3; k++) expect(between(list[k]!, list[(k + 1) % 3]!)).toBeCloseTo(120, 1);
  });

  it("tetrahedral: two bonds in the page 109.5° apart, a wedge and a hash opposite them", () => {
    const plane = angles("c", "line");
    const [wedge] = angles("c", "poly");
    const [hash] = angles("c", "path");
    expect(plane.length).toBe(2);
    expect(between(plane[0]!, plane[1]!)).toBeCloseTo(109.5, 1);
    expect(between(wedge!, hash!)).toBeCloseTo(40, 1);
    // The wedge and the hash sit either side of the line opposite the in-page pair.
    const away = (plane[0]! + plane[1]!) / 2 + 180;
    expect(between(wedge!, away)).toBeCloseTo(between(hash!, away), 1);
    const mark = scene.items.find((it) => it.name.startsWith("c.") && it.shape.kind === "arc");
    expect(mark?.shape).toMatchObject({ kind: "arc", r: 14 });
  });

  it("trigonal bipyramidal: axial bonds 180° apart, the equator at right angles to them", () => {
    const [up, down, left] = angles("d", "line");
    const [wedge] = angles("d", "poly");
    const [hash] = angles("d", "path");
    expect(between(up!, down!)).toBeCloseTo(180, 1);
    expect(between(up!, left!)).toBeCloseTo(90, 1);
    expect(between(wedge!, left!)).toBeCloseTo(between(hash!, left!), 1);
  });

  it("octahedral: six bonds in three opposite pairs", () => {
    const [up, down] = angles("e", "line");
    const wedges = angles("e", "poly");
    const hashes = angles("e", "path");
    expect(between(up!, down!)).toBeCloseTo(180, 1);
    expect(wedges.length).toBe(2);
    expect(hashes.length).toBe(2);
    for (const w of wedges) expect(hashes.some((h) => Math.abs(between(w, h) - 180) < 0.1)).toBe(true);
  });
});

describe("geometry helpers: limits and hostile text", () => {
  it("refuses bad shapes with a note, and draws the rest", () => {
    const scene = read(
      [
        "ok = dot",
        `regular ${LIMITS.sides + 1} 10`,
        "regular 2 10",
        "regular 5.5 10",
        "regular 6",
        "angle (0, 0) (0, 0) (10, 0)",
        "angle (0, 0) (10, 0)",
        "line (0, 0) (10, 0) (20, 0) wedge",
        "circle 5 hash",
      ].join("\n"),
    );
    expect(scene.items.map((it) => it.name)).toEqual(["ok"]);
    expect(scene.problems.map((p) => p.line)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("notes a let or helper that can't be worked out, and keeps going", () => {
    const scene = read("let $p = meet((0, 0), (1, 0), (0, 1), (1, 1))\nlet $q = $nothing\nlet = 3\nlet $big = polar((0, 0), 9999, 0) \nline (0, 0) {polar($big, 10, 0)}\nok = dot");
    expect(scene.problems.map((p) => p.message)).toEqual([
      "the lines are parallel: they don't meet",
      "$nothing isn't a number here",
      `"let" can't be a name`,
      `a number is larger than 10000`,
    ]);
    expect(scene.items.map((it) => it.name)).toEqual(["ok"]);
  });

  it("calls nothing but its own helpers", () => {
    for (const text of ["constructor(1)", "toString(1)", "__proto__(1)", "hasOwnProperty((1, 2))", "polar.call(1)", "eval(1)", "Function(1)"]) {
      expect(typeof value(text)).toBe("string");
    }
    expect(typeof value("(1, 2, 3)")).toBe("string");
    expect(typeof value("((1, 2), 3)")).toBe("string");
    expect(read("a = dot at ((1, 2), 3)").problems.length).toBe(1);
  });

  it("stays quick and finite on many helpers", () => {
    const lines = ["let $p = (0, 0)"];
    for (let k = 0; k < 200; k++) lines.push(`let $p = polar(mid($p, tangent((500, 500), (0, 0), 10, 1)), 1, ${k})`);
    lines.push("repeat $i 1..100:\n  line $p {polar($p, $i, $i * 7)} hash\n  regular 60 {$i / 10 + 1}");
    const t0 = performance.now();
    const scene = read(lines.join("\n"));
    const { svg } = still(scene);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(scene.items.length).toBe(200);
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it("never throws on random helper text", () => {
    const words = ["polar(", "mid(", "cut(", "tangent(", "meet(", "angle(", "(0, 0)", "(5, 5)", "$p", "10", "-3", ",", ")", "(", "{", "}", "let $p =", "line", "regular", "angle", "wedge", "hash", "side", "\n"];
    let seed = 11;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 300; k++) {
      const text = Array.from({ length: 25 }, () => words[Math.floor(rand() * words.length)]).join(" ");
      const { svg } = still(read(text));
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
  });
});

describe("found in review", () => {
  const timed = (text: string) => {
    const t0 = performance.now();
    const scene = read(text);
    still(scene);
    return { scene, ms: performance.now() - t0 };
  };
  const poly199 = "poly " + Array.from({ length: 199 }, (_, k) => `(${k}, ${k % 7})`).join(" ");

  it("caps the $ names in reach, so many lets can't slow every line", () => {
    const lets = Array.from({ length: 1400 }, (_, k) => `let $v${k}=1`);
    const lines: string[] = [];
    for (let k = 0; k < lets.length; k += 60) lines.push(lets.slice(k, k + 60).join(";"));
    lines.push(`repeat $i 1..100:\n  repeat $j 1..100:\n    ${poly199}`);
    const { scene, ms } = timed(lines.join("\n"));
    expect(ms).toBeLessThan(500);
    expect(scene.problems.filter((p) => /\$ names/.test(p.message)).length).toBe(1);
  });

  it("caps a def's inputs", () => {
    const params = Array.from({ length: 1500 }, (_, k) => `$p${k}`).join(" ");
    const { scene, ms } = timed(`def f ${params}:\n  dot\nrepeat $i 1..100:\n  repeat $j 1..100:\n    f ${Array.from({ length: 300 }, () => "1").join(" ")}`);
    expect(ms).toBeLessThan(500);
    expect(scene.problems[0]!.message).toMatch(/\$ names/);
  });

  it("keeps a hundred $ names, and refuses the next", () => {
    const hundred = Array.from({ length: 100 }, (_, k) => `let $v${k} = ${k}`).join("\n");
    expect(read(`${hundred}\nd = dot at ($v99, 0)`).problems).toEqual([]);
    expect(read(`${hundred}\nlet $more = 1`).problems[0]!.message).toMatch(/at most 100 \$ names/);
    expect(read(`${hundred}\nrepeat $i 1..2:\n  dot`).problems[0]!.message).toMatch(/at most 100 \$ names/);
  });

  it("refuses a regular shape larger than a number can be", () => {
    expect(read("regular 60 side 9000").problems[0]!.message).toMatch(/radius up to 10000/);
    expect(read("regular 60 side 9000").items).toEqual([]);
    expect(read("regular 6 side 9000").problems).toEqual([]);
  });

  it("refuses an angle with an arm of no length", () => {
    expect(value("angle((1, 1), (1, 1))")).toMatch(/two different points/);
    expect(value("angle((1, 1), (1, 1), (5, 0))")).toMatch(/two different points/);
    expect(value("angle((5, 0), (1, 1), (1, 1))")).toMatch(/two different points/);
  });

  it("refuses an angle mark whose arms point the same way", () => {
    const scene = read("angle (10, 0) (0, 0) (20, 0)");
    expect(scene.items).toEqual([]);
    expect(scene.problems[0]!.message).toMatch(/angle mark/);
  });

  it("refuses a circle with no radius for tangents and cuts", () => {
    for (const r of ["0", "-5"]) {
      expect(value(`tangent((20, 0), (0, 0), ${r}, 1)`)).toBe("a circle's radius is a positive number");
      expect(value(`cut((-20, 0), (20, 0), (0, 0), ${r}, 1)`)).toBe("a circle's radius is a positive number");
    }
  });

  it("labels an arc over a full turn at the middle of what is drawn", () => {
    // 0 to 450 draws 0 to 90: the label sits at 45, up and to the right.
    const svg = still(read('arc 10 0 450 "x" at (0, 0)')).svg;
    const [, x, y] = /<text x="([-\d.]+)" y="([-\d.]+)"/.exec(svg)!;
    expect(Number(x)).toBeGreaterThan(0);
    expect(Number(y)).toBeLessThan(0);
    expect(Number(x)).toBeCloseTo(-Number(y), 1);
  });

  it("names the reserved words in the help", () => {
    expect(SKETCH_HELP).toContain("`angle`, `regular` and `let` can't be names");
  });
});
