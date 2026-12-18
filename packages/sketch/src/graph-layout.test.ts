import { describe, expect, it } from "vitest";
import { type Box, boxOf, centre, textWidth } from "./geometry.ts";
import { plan, read, SKETCH_HELP, still } from "./index.ts";
import type { Item, Pt, Scene } from "./types.ts";

const byNameOf = (scene: Scene) => new Map(scene.items.map((it) => [it.name, it]));

const boxNamed = (scene: Scene, name: string): Box => {
  const found = scene.items.find((it) => it.name === name);
  if (!found) throw new Error(`no ${name}`);
  return boxOf(found, byNameOf(scene))!;
};

const at = (scene: Scene, name: string): Pt => centre(boxNamed(scene, name));

const links = (scene: Scene) => scene.items.filter((it): it is Item & { shape: { kind: "link" } } => it.shape.kind === "link");

const shapes = (scene: Scene) => scene.items.filter((it) => it.shape.kind !== "link" && !it.hidden);

function inside(p: Pt, b: Box, by: number): boolean {
  return p[0] > b.x0 + by && p[0] < b.x1 - by && p[1] > b.y0 + by && p[1] < b.y1 - by;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** Whether a segment passes through the inside of a box shrunk by `by` (clipped, Liang–Barsky). */
function segmentHitsBox(a: Pt, b: Pt, box: Box, by: number): boolean {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const sides: [number, number][] = [
    [-dx, a[0] - (box.x0 + by)],
    [dx, box.x1 - by - a[0]],
    [-dy, a[1] - (box.y0 + by)],
    [dy, box.y1 - by - a[1]],
  ];
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q <= 0) return false;
      continue;
    }
    if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return t0 < t1;
}

/** Every link that passes through a shape other than its own two ends. */
function linksThroughBoxes(scene: Scene): string[] {
  const byName = byNameOf(scene);
  const found: string[] = [];
  for (const link of links(scene)) {
    const { pts, from, to } = link.shape;
    for (const it of shapes(scene)) {
      if (it.name === from || it.name === to) continue;
      const box = boxOf(it, byName)!;
      for (let k = 1; k < pts.length; k++) {
        if (segmentHitsBox(pts[k - 1]!, pts[k]!, box, 0.5)) found.push(`${link.name} through ${it.name}`);
      }
    }
  }
  return [...new Set(found)];
}

/** Every label of a link that covers a shape. */
function labelsOnBoxes(scene: Scene): string[] {
  const byName = byNameOf(scene);
  const found: string[] = [];
  for (const link of links(scene)) {
    const spot = link.shape.labelAt;
    if (!link.label || !spot) continue;
    const half = textWidth(link.label, link.style.textSize) / 2;
    const tall = link.style.textSize * 0.6;
    const label = { x0: spot[0] - half, y0: spot[1] - tall, x1: spot[0] + half, y1: spot[1] + tall };
    for (const it of shapes(scene)) if (overlaps(label, boxOf(it, byName)!)) found.push(`${link.label} on ${it.name}`);
  }
  return found;
}

const SYSTEM = `title: Placing an order
client = rect "Web client"
api = rect "API gateway" fill blue
auth = rect "Auth service"
orders = rect "Orders service"
stock = rect "Stock service"
db = rect "Orders DB" round
cache = circle "Cache"
client -> api "HTTPS"
api -> auth "check token"
api -> orders
api -> stock
orders -> db "write"
stock -> cache
orders -> stock --> db
layout graph down`;

describe("layered graph layout", () => {
  it("lays out a system design in layers, top down, with nothing crossing a box", () => {
    const scene = read(SYSTEM);
    expect(scene.problems).toEqual([]);
    const y = (n: string) => at(scene, n)[1];
    expect(y("client")).toBeLessThan(y("api"));
    expect(y("api")).toBeLessThan(y("auth"));
    expect(y("auth")).toBeCloseTo(y("orders"));
    expect(y("orders")).toBeLessThan(y("stock"));
    expect(y("stock")).toBeLessThan(y("db"));
    for (const [a, b] of [["auth", "orders"], ["orders", "stock"], ["db", "cache"]] as const) {
      expect(overlaps(boxNamed(scene, a), boxNamed(scene, b))).toBe(false);
    }
    expect(linksThroughBoxes(scene)).toEqual([]);
    expect(labelsOnBoxes(scene)).toEqual([]);
    const { svg } = still(scene);
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect(svg.match(/class="sk-h"/g)!.length).toBe(links(scene).length);
  });

  it("runs links orthogonally, from border to border, with arrowheads pointing in", () => {
    const scene = read(SYSTEM);
    for (const link of links(scene)) {
      const pts = link.shape.pts;
      for (let k = 1; k < pts.length; k++) {
        const [a, b] = [pts[k - 1]!, pts[k]!];
        expect(Math.abs(a[0] - b[0]) < 1e-6 || Math.abs(a[1] - b[1]) < 1e-6).toBe(true);
      }
      const end = pts[pts.length - 1]!;
      const before = pts[pts.length - 2]!;
      const target = boxNamed(scene, link.shape.to);
      // Ends just outside the target's top, coming straight down into it.
      expect(end[1]).toBeLessThan(target.y0 + 0.01);
      expect(target.y0 - end[1]).toBeLessThan(3);
      expect(before[0]).toBeCloseTo(end[0]);
      expect(before[1]).toBeLessThan(end[1]);
    }
  });

  it("lays out linked shapes with no place left to right without being asked", () => {
    const scene = read('user = circle "User"\napi = rect "API"\ndb = rect "DB"\nnote = text "loose"\nuser -> api -> db');
    const x = (n: string) => at(scene, n)[0];
    expect(x("user")).toBeLessThan(x("api"));
    expect(x("api")).toBeLessThan(x("db"));
    expect(at(scene, "user")[1]).toBeCloseTo(at(scene, "db")[1]);
    // The shape with no links stays in a row, above the graph.
    expect(boxNamed(scene, "note").y1).toBeLessThan(boxNamed(scene, "api").y0);
  });

  it("breaks a cycle and still points every arrow the way it was written", () => {
    const scene = read('a = rect "Plan"\nb = rect "Do"\nc = rect "Check"\nd = rect "Act"\na -> b -> c -> d -> a\nlayout graph');
    expect(scene.problems).toEqual([]);
    const xs = ["a", "b", "c", "d"].map((n) => at(scene, n)[0]);
    expect(xs).toEqual([...xs].sort((p, q) => p - q));
    expect(linksThroughBoxes(scene)).toEqual([]);
    const back = links(scene).find((l) => l.shape.from === "d")!;
    const end = back.shape.pts[back.shape.pts.length - 1]!;
    const a = boxNamed(scene, "a");
    expect(Math.hypot(end[0] - centre(a)[0], end[1] - centre(a)[1])).toBeLessThan(Math.hypot(back.shape.pts[0]![0] - centre(a)[0], back.shape.pts[0]![1] - centre(a)[1]));
  });

  it("routes long links through gaps of their own, never through a box", () => {
    // A seeded random graph of 30 shapes and 50 links, many of them long.
    let seed = 11;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lines = Array.from({ length: 30 }, (_, k) => (k % 3 ? `n${k} = rect "Node ${k}"` : `n${k} = circle "${k}"`));
    for (let k = 0; k < 50; k++) {
      const a = Math.floor(rand() * 30);
      const b = Math.floor(rand() * 30);
      if (a !== b) lines.push(`n${a} -> n${b}${k % 4 ? "" : ` "step ${k}"`}`);
    }
    for (const dir of ["down", "right"]) {
      const scene = read([...lines, `layout graph ${dir}`].join("\n"));
      expect(scene.problems).toEqual([]);
      expect(linksThroughBoxes(scene)).toEqual([]);
      expect(labelsOnBoxes(scene)).toEqual([]);
      const all = shapes(scene).map((it) => boxNamed(scene, it.name));
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlaps(all[i]!, all[j]!)).toBe(false);
    }
  });

  it("rounds a curved link's corners", () => {
    const { svg } = still(read('a = rect "A"\nb = rect "B"\nc = rect "C"\na -> b\na -> c curved\nlayout graph down'));
    expect(svg).toMatch(/<path d="M[^"]*Q[^"]*"[^>]*class="sk-d"/);
  });
});

describe("tree layout", () => {
  const ORG = `ceo = rect "CEO"
cto = rect "CTO"
cfo = rect "CFO"
web = rect "Web"
data = rect "Data"
infra = rect "Infrastructure"
books = rect "Accounts"
ceo -> cto
ceo -> cfo
cto -> web
cto -> data
cto -> infra
cfo -> books
layout tree`;

  it("draws an org chart tidily, each parent centred over its children", () => {
    const scene = read(ORG);
    expect(scene.problems).toEqual([]);
    const [ceo, cto, cfo, web, data, infra, books] = ["ceo", "cto", "cfo", "web", "data", "infra", "books"].map((n) => at(scene, n));
    expect(ceo![0]).toBeCloseTo((cto![0] + cfo![0]) / 2);
    expect(cto![0]).toBeCloseTo((web![0] + infra![0]) / 2);
    expect(cfo![0]).toBeCloseTo(books![0]);
    expect(cto![1]).toBeCloseTo(cfo![1]);
    expect(web![1]).toBeCloseTo(books![1]);
    expect(ceo![1]).toBeLessThan(cto![1]);
    expect(cto![1]).toBeLessThan(data![1]);
    expect(boxNamed(scene, "infra").x1).toBeLessThan(boxNamed(scene, "books").x0);
    expect(linksThroughBoxes(scene)).toEqual([]);
    // Each link leaves its parent's middle: an elbow down, across and down.
    for (const link of links(scene)) {
      expect(link.shape.pts[0]![0]).toBeCloseTo(at(scene, link.shape.from)[0]);
      expect(link.shape.pts.length === 2 || link.shape.pts.length === 4).toBe(true);
    }
  });

  it("draws a parse tree on its side", () => {
    const scene = read(`e = circle "+"
l = circle "*"
r = circle "-"
a = circle "2"
b = circle "x"
c = circle "y"
d = circle "1"
e -> l; e -> r; l -> a; l -> b; r -> c; r -> d
layout tree right gap 8`);
    expect(scene.problems).toEqual([]);
    expect(at(scene, "e")[0]).toBeLessThan(at(scene, "l")[0]);
    expect(at(scene, "e")[1]).toBeCloseTo((at(scene, "l")[1] + at(scene, "r")[1]) / 2);
    expect(at(scene, "a")[0]).toBeCloseTo(at(scene, "d")[0]);
    expect(linksThroughBoxes(scene)).toEqual([]);
  });

  it("lays out a forest and a tree with a cycle, drawing the extra links straight", () => {
    const scene = read('a = rect "A"\nb = rect "B"\nc = rect "C"\nx = rect "X"\ny = rect "Y"\na -> b -> c -> a\nx -> y\nlayout tree');
    expect(scene.problems).toEqual([]);
    expect(at(scene, "a")[1]).toBeLessThan(at(scene, "b")[1]);
    expect(at(scene, "x")[1]).toBeCloseTo(at(scene, "a")[1]);
    const back = links(scene).find((l) => l.shape.from === "c")!;
    expect(back.shape.pts.length).toBe(2);
    expect(still(scene).svg).not.toMatch(/NaN|Infinity/);
  });
});

describe("layout with the rest of the language", () => {
  it("keeps each shape's place when shapes appear step by step", () => {
    const whole = read('a = rect "A"\nb = rect "B"\nc = rect "C"\na -> b\na -> c\nlayout tree');
    const stepped = read('a = rect "A"\nstep: Then B\nb = rect "B"\na -> b\nstep: Then C\nc = rect "C"\na -> c\nlayout tree');
    for (const n of ["a", "b", "c"]) expect(at(stepped, n)).toEqual(at(whole, n));
    const plans = plan(stepped);
    expect(plans.length).toBe(3);
    expect(plans[0]!.end.get("c")!.opacity).toBe(0);
    expect(plans[2]!.end.get("c")).toMatchObject({ opacity: 1, dx: 0, dy: 0 });
  });

  it("sends a flow along the routed links", () => {
    const scene = read('a = rect "A"\nb = rect "B"\nc = rect "C"\nd = rect "D"\na -> b -> d\na -> c -> d\nlayout graph down\nflow a -> c -> d');
    const dot = scene.items.find((it) => it.hidden)!;
    const frames = plan(scene)[0]!.tracks.find((t) => t.name === dot.name)!.frames;
    expect(frames.length).toBeGreaterThan(10);
  });

  it("lays out only the shapes it names, and routes afresh a link whose end is moved after", () => {
    const scene = read('a = rect "A"\nb = rect "B"\nc = rect "C" at (0, 0)\na -> b\nb -> c\nlayout graph a b\nnote = text "note"\nnote right of b\nlayout graph down c note');
    expect(scene.problems).toEqual([]);
    expect(at(scene, "c")).not.toEqual([0, 0]);
    const moved = read('a = rect "A"\nb = rect "B"\na -> b\nlayout graph\nb below a gap 40');
    expect(links(moved)[0]!.shape.pts.length).toBe(2);
    expect(links(moved)[0]!.shape.labelAt).toBeUndefined();
  });

  it("draws the same picture every time", () => {
    expect(still(read(SYSTEM)).svg).toBe(still(read(SYSTEM)).svg);
    expect(still(read(`sketchy\n${SYSTEM}`)).svg).toBe(still(read(`sketchy\n${SYSTEM}`)).svg);
  });

  it("is taught in the help", () => {
    expect(SKETCH_HELP).toContain("layout graph");
    expect(SKETCH_HELP).toContain("layout tree");
  });
});

describe("layout limits and hostile text", () => {
  it("lays out 200 shapes and 99 links quickly", () => {
    const lines = Array.from({ length: 200 }, (_, k) => `n${k} = rect "Service ${k}"`);
    for (let k = 1; k < 100; k++) lines.push(`n${Math.floor(k / 3)} -> n${k * 2 % 200}`);
    const text = [...lines, "layout graph down"].join("\n");
    read(text);
    const t0 = performance.now();
    const scene = read(text);
    const ms = performance.now() - t0;
    expect(scene.items.length).toBe(299);
    expect(ms).toBeLessThan(250);
    expect(linksThroughBoxes(scene)).toEqual([]);
  });

  it("keeps the work bounded with as many long links as a sketch can hold", () => {
    // A chain of 100 and 199 links from its top to its bottom: each passes 99 layers.
    const lines = Array.from({ length: 100 }, (_, k) => `n${k} = dot`);
    for (let k = 1; k < 100; k++) lines.push(`n${k - 1} -> n${k}`);
    for (let k = 0; k < 120; k++) lines.push(`n0 -> n99`);
    const t0 = performance.now();
    const scene = read([...lines, "layout graph"].join("\n"));
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(scene.items.length).toBe(300);
    expect(still(scene).svg).not.toMatch(/NaN|Infinity/);
  });

  it("escapes labels and reads only what it knows", () => {
    const scene = read('a = rect "<b>A</b>"\nb = rect "B"\na -> b "<script>x</script>"\nlayout graph down gap 900\nlayout banana\nlayout tree nothing\nlayout = rect');
    const { svg } = still(scene);
    expect(svg).not.toMatch(/<script|<b>/);
    expect(svg).toContain("&#60;script&#62;");
    expect(scene.problems.map((p) => p.line)).toEqual([5, 6, 7]);
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it("never throws on random layout text", () => {
    const words = ["layout", "graph", "tree", "down", "right", "a", "b", "c", "=", "rect", "circle", "->", "<-", "--", '"x"', "gap", "-5", "at", "(1, 2)", "curved", "step:", "flow", ";", "\n", "\n"];
    let seed = 3;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 300; k++) {
      const text = Array.from({ length: 40 }, () => words[Math.floor(rand() * words.length)]).join(" ");
      const { svg } = still(read(text));
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
  });
});

describe("found in review", () => {
  const seeded = (start: number) => {
    let seed = start;
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  };

  it("reads repeated layout lines quickly, laying each shape out once", () => {
    const lines = Array.from({ length: 23 }, (_, k) => `n${k} = rect "N${k}"`);
    // Every shape linked to every other, a line for each shape's links (cut at the 300 shapes a sketch holds).
    for (let a = 0; a < 23; a++) lines.push(Array.from({ length: 23 }, (_, b) => b).filter((b) => b !== a).map((b) => `n${a} -> n${b}`).join("; "));
    const names = Array.from({ length: 23 }, (_, k) => `n${k}`).join(" ");
    lines.push("repeat $a 1..100:", ...Array.from({ length: 9 }, () => `  layout graph ${names}`));
    const t0 = performance.now();
    const scene = read(lines.join("\n"));
    expect(performance.now() - t0).toBeLessThan(300);
    expect(scene.placements.filter((p) => p.kind === "graph").length).toBe(1);
    expect(scene.problems.some((p) => /already laid out/.test(p.message))).toBe(true);
  });

  it("caps the shapes all layout lines lay out together", () => {
    const lines = Array.from({ length: 100 }, (_, k) => `n${k} = dot`);
    // Each line a new shape and the same 20 laid out before: 2,100 names asked for in 100 lines.
    const old = Array.from({ length: 20 }, (_, k) => `n${k}`).join(" ");
    const layouts = Array.from({ length: 100 }, (_, k) => `layout graph n${k} ${old}`);
    for (let k = 0; k < layouts.length; k += 10) lines.push(layouts.slice(k, k + 10).join("; "));
    const t0 = performance.now();
    const scene = read(lines.join("\n"));
    expect(performance.now() - t0).toBeLessThan(300);
    expect(scene.problems.some((p) => /at most 300 shapes in all/.test(p.message))).toBe(true);
  });

  it("never routes a link through a box, the row of loose shapes included", () => {
    const rand = seeded(5);
    for (let k = 0; k < 2000; k++) {
      const count = 3 + Math.floor(rand() * 8);
      const lines = Array.from({ length: count }, (_, n) => (rand() < 0.3 ? `n${n} = circle "${n}"` : `n${n} = rect "Shape ${n}"`));
      lines.push('loose = rect "On its own"');
      for (let e = 0; e < count * 2; e++) {
        const a = Math.floor(rand() * count);
        const b = Math.floor(rand() * count);
        if (a !== b) lines.push(`n${a} -> n${b}${rand() < 0.5 ? ' "a label"' : ""}`);
      }
      const dir = rand() < 0.5 ? "" : "\nlayout graph down";
      const scene = read(lines.join("\n") + dir);
      expect(linksThroughBoxes(scene), lines.join("; ") + dir).toEqual([]);
    }
  });

  it("keeps the bends of many long links under the row of loose shapes", () => {
    const lines = ['loose = rect "A loose shape, quite a wide one"', 'n0 = rect "Start"', 'm0 = rect "Other"', 'n1 = rect "Middle"', 'n2 = rect "End"', "m0 -> n1 -> n2"];
    const scene = read([...lines, ...Array.from({ length: 10 }, () => "n0 -> n2")].join("\n"));
    const row = boxNamed(scene, "loose");
    for (const link of links(scene)) for (const pt of link.shape.pts) expect(pt[1]).toBeGreaterThan(row.y1);
    expect(linksThroughBoxes(scene)).toEqual([]);
  });

  it("refuses layout inside a def", () => {
    const scene = read('def thing:\n  a = rect "A"\n  b = rect "B"\n  a -> b\n  layout graph down\nt = thing\nu = thing');
    expect(scene.problems.map((p) => p.message)).toContain("layout can't be used inside a def; lay out the instances instead");
    expect(scene.placements.some((p) => p.kind === "graph")).toBe(false);
    expect(still(scene).svg).not.toMatch(/NaN|Infinity/);
  });

  it("still lays out linked shapes that a layout line leaves out", () => {
    const scene = read('a = rect "A"\nb = rect "B"\nc = rect "C"\nd = rect "D"\ne = rect "E"\na -> b\nc -> d\nc -> e\nlayout graph down a b');
    expect(at(scene, "a")[1]).toBeLessThan(at(scene, "b")[1]);
    // Laid out left to right, not set in a row: d and e one above the other, right of c.
    expect(at(scene, "d")[0]).toBeCloseTo(at(scene, "e")[0]);
    expect(at(scene, "d")[1]).not.toBeCloseTo(at(scene, "e")[1]);
    expect(boxNamed(scene, "c").x1).toBeLessThan(boxNamed(scene, "d").x0);
    expect(linksThroughBoxes(scene)).toEqual([]);
  });

  it("puts each layout with no place under the one before", () => {
    const scene = read('a = rect "A"\nb = rect "B"\nc = rect "C"\nd = rect "D"\ne = rect "E"\nf = rect "F"\na -> b -> c\nd -> e -> f\nlayout graph a b c\nlayout graph d e f');
    const first = ["a", "b", "c"].map((n) => boxNamed(scene, n));
    const second = ["d", "e", "f"].map((n) => boxNamed(scene, n));
    for (const top of first) for (const bottom of second) expect(bottom.y0).toBeGreaterThan(top.y1);
    expect(linksThroughBoxes(scene)).toEqual([]);
  });

  it("keeps a long link clear of the boxes with gap 0", () => {
    const scene = read('a = rect "A"\nb = rect "Wide box B"\nc = rect "C"\nd = rect "D"\na -> b -> c\na -> c\na -> d\nd -> c\nlayout graph down gap 0');
    expect(linksThroughBoxes(scene)).toEqual([]);
    const long = links(scene).find((l) => l.shape.from === "a" && l.shape.to === "c")!;
    const b = boxNamed(scene, "b");
    expect(at(scene, "d")[1]).toBeCloseTo(at(scene, "b")[1]);
    // The stretch of the long link that passes b's layer runs at least a track's width from the boxes beside it.
    const pts = long.shape.pts;
    const passing = pts.slice(1).filter((pt, k) => pt[0] === pts[k]![0] && Math.min(pt[1], pts[k]![1]) < b.y0 && Math.max(pt[1], pts[k]![1]) > b.y1);
    expect(passing.length).toBe(1);
    const x = passing[0]![0];
    for (const box of ["b", "d"].map((n) => boxNamed(scene, n))) expect(Math.min(Math.abs(x - box.x0), Math.abs(x - box.x1))).toBeGreaterThanOrEqual(5.9);
  });

  it("draws links between the same two shapes apart, their labels too", () => {
    for (const dir of ["", " down"]) {
      const scene = read(`a = rect "A"\nb = rect "B"\na -> b "one"\na -> b "two"\nb -> a "back"\nlayout graph${dir}`);
      const all = links(scene);
      const paths = new Set(all.map((l) => JSON.stringify(l.shape.pts)));
      expect(paths.size).toBe(3);
      const spots = all.map((l) => l.shape.labelAt!);
      const half = (l: (typeof all)[number]) => textWidth(l.label!, l.style.textSize) / 2;
      for (let i = 0; i < 3; i++) {
        for (let j = i + 1; j < 3; j++) {
          const apartAcross = Math.abs(spots[i]![0] - spots[j]![0]) >= half(all[i]!) + half(all[j]!);
          const apartDown = Math.abs(spots[i]![1] - spots[j]![1]) >= all[i]!.style.textSize;
          expect(apartAcross || apartDown).toBe(true);
        }
      }
      expect(labelsOnBoxes(scene)).toEqual([]);
    }
  });
});
