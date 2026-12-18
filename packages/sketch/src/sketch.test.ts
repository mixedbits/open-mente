import { describe, expect, it } from "vitest";
import { evaluate } from "./expr.ts";
import { A_REQUEST } from "./gallery.ts";
import { boxOf, centre } from "./geometry.ts";
import { hasDrawing, LIMITS, plan, read, SKETCH_HELP, still } from "./index.ts";
import type { Item, Scene } from "./types.ts";

const item = (scene: Scene, name: string): Item => {
  const found = scene.items.find((it) => it.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const centreOf = (scene: Scene, name: string) => {
  const byName = new Map(scene.items.map((it) => [it.name, it]));
  return centre(boxOf(item(scene, name), byName)!);
};

describe("reading a sketch", () => {
  it("has a drawing when it has flat shapes or solids, and none when nothing could be read", () => {
    expect(hasDrawing(read('a = rect "A"'))).toBe(true);
    expect(hasDrawing(read("view 3d\nbox 10"))).toBe(true);
    expect(hasDrawing(read("views front\nbox 10"))).toBe(true);
    expect(hasDrawing(read("%%% nothing"))).toBe(false);
    expect(hasDrawing(read(""))).toBe(false);
  });

  it("reads shapes, a row and links, with no problems", () => {
    const scene = read(A_REQUEST);
    expect(scene.problems).toEqual([]);
    expect(scene.title).toBe("A request");
    const [u, a, d] = ["user", "api", "db"].map((n) => centreOf(scene, n));
    expect(u![1]).toBeCloseTo(a![1]!);
    expect(a![0]).toBeGreaterThan(u![0]!);
    expect(d![0]).toBeGreaterThan(a![0]!);
    const link = scene.items.find((it) => it.shape.kind === "link" && it.label === "HTTPS")!;
    expect(link.shape.kind === "link" && link.shape.pts.length).toBe(2);
    expect(scene.steps).toEqual(["", "The request travels"]);
  });

  it("fits a box to its label", () => {
    const scene = read('a = rect "A much longer label"\nb = rect "B"');
    const a = item(scene, "a").shape;
    const b = item(scene, "b").shape;
    expect(a.kind === "rect" && b.kind === "rect" && a.w > b.w).toBe(true);
  });

  it("places beside, inside and between exactly", () => {
    const scene = read("a = rect 20 10 at (50, 50)\nb = rect 10 10\nb right of a gap 5\nc = dot\nc inside a\nd = dot\nd between a b");
    expect(centreOf(scene, "b")).toEqual([70, 50]);
    expect(centreOf(scene, "c")).toEqual([50, 50]);
    expect(centreOf(scene, "d")).toEqual([60, 50]);
  });

  it("makes defs, repeats with arithmetic, and names with *", () => {
    const scene = read(`def cell $n:
  sq = rect 12 12
  text "$n"
repeat $i 1..5:
  c$i = cell {$i + 1}
row c* gap 2 at (100, 60)`);
    expect(scene.problems).toEqual([]);
    const centres = [1, 2, 3, 4, 5].map((i) => centreOf(scene, `c${i}`));
    expect(centres[2]).toEqual([100, 60]);
    expect(centres[1]![0] - centres[0]![0]).toBeCloseTo(14);
    expect(item(scene, "c3.sq").shape.kind).toBe("rect");
    expect(scene.items.some((it) => it.label === "4")).toBe(true);
  });

  it("puts a def's parts at its place", () => {
    const scene = read("def pin:\n  head = circle 3 at (0, -6)\n  line (0, -3) (0, 6)\np = pin at (40, 30)");
    expect(centreOf(scene, "p.head")).toEqual([40, 24]);
  });

  it("reads arithmetic, and nothing else", () => {
    const vars = new Map([["a", 3]]);
    expect(evaluate("2 + $a * 4", vars)).toBe(14);
    expect(evaluate("cos(60) * 2", vars)).toBeCloseTo(1);
    expect(evaluate("2 ^ 3 ^ 2", vars)).toBe(512);
    expect(evaluate("{$a + 1} * 2", vars)).toBe(8);
    expect(typeof evaluate("alert(1)", vars)).toBe("string");
    expect(typeof evaluate("constructor", vars)).toBe("string");
    expect(typeof evaluate("10 ^ 400", vars)).toBe("string");
  });

  it("notes what it can't read and draws the rest", () => {
    const scene = read('a = rect "A"\nwobble a\nb = circle -4\nc = rect "C" sparkly\nd -> a');
    expect(scene.items.map((it) => it.name)).toContain("a");
    expect(scene.problems.map((p) => p.line)).toEqual([2, 3, 4, 5]);
  });
});

describe("limits and hostile text", () => {
  it("escapes labels and titles: nothing written becomes markup", () => {
    const { svg, words } = still(read('title: <script>alert(1)</script>\na = rect "<img src=x onerror=alert(1)>"\nb = text “say "hi" onload="x"”'));
    expect(svg).not.toMatch(/<script|<img/);
    expect(svg).toContain("&#60;img");
    expect(svg).toContain("say &#34;hi&#34; onload=&#34;x&#34;");
    expect(words).toContain("<img"); // words are text, for the page to put in as text
  });

  it("refuses a path with anything but path steps", () => {
    const scene = read('path "M 0 0 L 10 10 url(javascript:alert(1))"');
    expect(scene.items).toEqual([]);
    expect(scene.problems[0]!.message).toMatch(/path/);
  });

  it("caps shapes, repeats, nesting and motion", () => {
    expect(read("repeat $i 1..101:\n  dot").problems[0]!.message).toMatch(/at most 100/);
    const many = read("repeat $i 1..100:\n  repeat $j 1..4:\n    dot");
    expect(many.items.length).toBe(LIMITS.items);
    const nested = read("repeat $a 1..100:\n  repeat $b 1..100:\n    repeat $c 1..100:\n      repeat $d 1..100:");
    expect(nested.problems.some((p) => /statements/.test(p.message))).toBe(true);
    const recursive = read("def a:\n  x = a\n  dot\ny = a");
    expect(recursive.problems.some((p) => /deep/.test(p.message))).toBe(true);
    const long = read("a = dot\n" + Array.from({ length: 31 }, () => "pulse a 1s").join("\n"));
    expect(long.problems.some((p) => /30 seconds/.test(p.message))).toBe(true);
    expect(read("x".repeat(LIMITS.text + 1)).problems[0]!.message).toMatch(/characters/);
  });

  it("never throws on random text, and always draws an SVG", () => {
    const words = ["rect", "circle", "a", "b", "=", "->", "(1, 2)", '"x"', "{", "}", "draw", "move", "to", "def", "repeat", "$i", "1..3:", "row", "right", "of", "step:", "flow", "along", ";", "#", "path", '"M 0 0"', "-5", "1s", "&", "group", "  ", "\n"];
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 400; k++) {
      const text = Array.from({ length: 30 }, () => words[Math.floor(rand() * words.length)]).join(" ");
      const { svg } = still(read(text));
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).not.toContain("NaN");
    }
  });
});

describe("motion", () => {
  it("hides what is drawn in until it is drawn", () => {
    const scene = read("a = circle 10\nb = rect 20 10\ndraw a 1s & fade in b\nmove a by (20, 0)");
    const [p] = plan(scene);
    expect(p!.start.get("a")!.opacity).toBe(0);
    expect(p!.start.get("b")!.opacity).toBe(0);
    expect(p!.end.get("a")).toMatchObject({ opacity: 1, dx: 20, dy: 0 });
    expect(p!.tracks.some((t) => t.name === "a" && t.part === "stroke")).toBe(true);
    expect(p!.length).toBeCloseTo(1.8);
  });

  it("shows a later step's shapes only when it comes", () => {
    const scene = read("a = dot\nstep: Then\nb = dot\nstep: And then\nc = circle 5\ndraw c");
    const plans = plan(scene);
    expect(plans.length).toBe(3);
    expect(plans[0]!.end.get("b")!.opacity).toBe(0);
    expect(plans[1]!.end.get("b")!.opacity).toBe(1);
    expect(plans[2]!.start.get("c")!.opacity).toBe(0);
    expect(plans[2]!.end.get("c")!.opacity).toBe(1);
  });

  it("sends a dot along the links of a flow, and hides it after", () => {
    const scene = read(A_REQUEST);
    const plans = plan(scene);
    const dot = scene.items.find((it) => it.hidden)!;
    const track = plans[1]!.tracks.find((t) => t.name === dot.name)!;
    expect(track.frames.length).toBeGreaterThan(10);
    expect(plans[1]!.end.get(dot.name)!.opacity).toBe(0);
    expect(still(scene).svg).toContain(`data-k="${dot.name}" opacity="0"`);
  });

  it("moves along a circle's outline and rotates about a point", () => {
    const scene = read("orbit = circle 30 at (100, 60) dashed\nplanet = dot at (100, 30)\nmove planet along orbit 3s\nrotate planet 90 about (100, 60)");
    const end = plan(scene)[0]!.end.get("planet")!;
    expect(end.dx).toBeCloseTo(0, 0);
    expect(end.rot).toBe(90);
    expect(end.px).toBeCloseTo(100);
    expect(end.py).toBeCloseTo(60);
  });
});

describe("the still and the words", () => {
  it("draws the picture as it ends, with its words", () => {
    const { svg, words } = still(read(A_REQUEST));
    expect(svg).toMatch(/^<svg[^>]+viewBox="0 0 /);
    expect(svg).toContain("<title>A request</title>");
    expect(words).toBe(
      "A request. A user calls the API, which reads the database. Labelled: User, Orders API, Database. Connections: User to Orders API (HTTPS); Orders API to Database. In 2 steps: The request travels.",
    );
  });

  it("can back a line's label with a box instead of a stroke, for a reader that ignores paint-order (a PDF's)", () => {
    const text = 'a = rect "A"\nb = rect "B"\nrow a b gap 60\na -> b "HTTPS"';
    const stroked = still(read(text)).svg;
    expect(stroked).toMatch(/paint-order="stroke"[^>]*>HTTPS</);
    const boxed = still(read(text), { halo: "rect" }).svg;
    expect(boxed).not.toContain("paint-order");
    expect(boxed).toMatch(/<rect [^>]*fill="#ffffff" fill-opacity="0.85"\/><text [^>]*>HTTPS<\/text>/);
  });

  it("draws a sketchy picture the same every time", () => {
    const text = "sketchy\na = rect 40 20\nb = circle 10\na -> b";
    expect(still(read(text)).svg).toBe(still(read(text)).svg);
    expect(still(read(text)).svg).not.toContain("<rect");
  });

  it("teaches every motion and placement it reads", () => {
    for (const word of ["draw", "fade in", "move", "along", "rotate", "scale", "pulse", "highlight", "flow", "wait", "right of", "inside", "between", "row", "grid", "ring", "align", "def", "repeat", "step:", "sketchy"]) {
      expect(SKETCH_HELP).toContain(word);
    }
  });
});

describe("found in review", () => {
  const fast = (text: string) => {
    const t0 = performance.now();
    const scene = read(text);
    plan(scene);
    still(scene);
    return { scene, ms: performance.now() - t0 };
  };

  it("opens each group once, however often it is listed", () => {
    const lines = ['a = rect "A"', "g1 = group a a a a a a a a a a"];
    for (let k = 2; k <= 12; k++) lines.push(`g${k} = group ${Array.from({ length: 10 }, () => `g${k - 1}`).join(" ")}`);
    lines.push("row g12 a", "move g11 by (1, 1)");
    expect(fast(lines.join("\n")).ms).toBeLessThan(500);
  });

  it("caps the names a sketch looks up", () => {
    const text = "repeat $i 1..100:\n  c$i = dot\nrepeat $a 1..30:\n  repeat $b 1..30:\n    row " + Array.from({ length: 50 }, () => "c*").join(" ");
    const { scene, ms } = fast(text);
    expect(ms).toBeLessThan(1000);
    expect(scene.problems.filter((p) => /looks up/.test(p.message)).length).toBe(1);
  });

  it("never draws NaN or Infinity", () => {
    for (const text of ['a = rect "A"\na -> a', 'a = rect "A"\nb = ellipse 5 3\nb inside a\na -> b\nc = text "c"\nc inside a\nc -> a', 'path "M 0 0 L 1e999 0"']) {
      const { svg } = still(read(text));
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
    expect(read('a = rect "A"\na -> a').problems[0]!.message).toMatch(/two different/);
  });

  it("takes a path's label from its second quotes", () => {
    const scene = read('p = path "M 0 0 L 50 0" "Label"');
    expect(item(scene, "p").label).toBe("Label");
  });

  it("adds motions on one item that play together", () => {
    const end = (text: string) => plan(read(text))[0]!;
    const both = end("a = dot at (0, 0)\nmove a by (10, 0) & move a by (0, 10)");
    const track = both.tracks.filter((t) => t.name === "a" && t.part === "item");
    expect(track.length).toBe(1);
    expect(track[0]!.frames[15]!.transform).toMatch(/^translate\(5px, 5px\)/);
    expect(both.end.get("a")).toMatchObject({ dx: 10, dy: 10 });

    const rolling = end("c = line (0, 50) (100, 50)\nw = circle 5 at (0, 50)\nmove w along c 2s & rotate w 360 2s");
    const frames = rolling.tracks.find((t) => t.name === "w")!.frames;
    expect(frames[15]!.transform).toMatch(/^translate\(50px, 0px\).*rotate\(180deg\)/);

    const fading = end("a = dot\nfade in a & move a by (40, 0)");
    const f = fading.tracks.find((t) => t.name === "a")!.frames;
    expect(f[0]!.opacity).toBe(0);
    expect(f[f.length - 1]!.opacity).toBe(1);
  });

  it("keeps what is drawn in a later step hidden until then", () => {
    const plans = plan(read('a = rect "A"\nstep: two\nb = dot\nstep: three\ndraw a'));
    expect(plans.map((p) => [p.start.get("a")!.opacity, p.end.get("a")!.opacity])).toEqual([[0, 0], [0, 0], [0, 1]]);
  });

  it("keeps a caption whole, # and ; included", () => {
    const scene = read("title: C# basics; part 1\nalt: A; B # C\nstep: First; then");
    expect([scene.title, scene.alt, scene.steps[0]]).toEqual(["C# basics; part 1", "A; B # C", "First; then"]);
  });
});

