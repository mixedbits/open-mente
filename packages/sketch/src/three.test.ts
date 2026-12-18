import { afterEach, describe, expect, it, vi } from "vitest";
import { read, SKETCH_HELP, still } from "./index.ts";
import { LIMITS_3D, type Solid, type Three, type Vec3 } from "./three.ts";
import { LIGHT } from "./render.ts";
import { dragCamera, keyCamera, orbitCamera, runOrbit, TURN_HINT, turnThree, viewSegments } from "./views.ts";

const threeOf = (text: string): Three => {
  const scene = read(text);
  expect(scene.problems).toEqual([]);
  return scene.three!;
};

const middle = (pts: Vec3[]): Vec3 =>
  pts.reduce<Vec3>((m, p) => [m[0] + p[0] / pts.length, m[1] + p[1] / pts.length, m[2] + p[2] / pts.length], [0, 0, 0]);

/** Every face of a convex solid turns its corners counterclockwise seen from outside. */
const facesPointOut = (solid: Solid): boolean => {
  const centre = middle(solid.verts);
  return solid.faces.every((face) => {
    const [a, b, c] = face.map((k) => solid.verts[k]!) as [Vec3, Vec3, Vec3];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normal = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const out = middle(face.map((k) => solid.verts[k]!)).map((x, k) => x - centre[k]!);
    return normal[0]! * out[0]! + normal[1]! * out[1]! + normal[2]! * out[2]! > 0;
  });
};

describe("3D solids", () => {
  it("reads each solid, with its faces pointing out", () => {
    const three = threeOf(`view 3d
box 20 10 5 at (0, 0, 0) red "Box"
sphere 8 at (30, 0, 0)
cylinder 5 12 at (60, 0, 0) axis x
cone 5 12 at (90, 0, 0) axis y
plane 40 30
extrude 6 (0, 0) (20, 0) (20, 8) (8, 8) (8, 20) (0, 20) at (0, 40, 0)
mesh (0, 0, 0) (10, 0, 0) (0, 10, 0) (0, 0, 10) faces (0, 2, 1) (0, 1, 3) (0, 3, 2) (1, 2, 3)`);
    expect(three.solids.map((s) => s.faces.length)).toEqual([6, 128, 18, 17, 1, 8, 4]);
    for (const k of [0, 1, 2, 3]) expect(facesPointOut(three.solids[k]!)).toBe(true);
    expect(three.solids[0]!.verts.map((v) => v[2])).toContain(2.5);
    expect(three.solids[2]!.verts.every((v) => Math.abs(v[0] - 60) <= 6)).toBe(true); // along x: 12 long
    expect(three.solids.map((s) => s.closed)).toEqual([true, true, true, true, false, true, false]);
    const { svg, words } = still(read(`view 3d\nbox 20 "Box"\nlabel "Corner" at (10, -10, 10)`));
    expect(svg).toContain('<g class="sk-3d"><polygon');
    expect(svg).toContain(">Corner</text>");
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect(words).toContain("Labelled: Box, Corner.");
  });

  it("turns an extrusion drawn clockwise to face out like one drawn counterclockwise", () => {
    const three = threeOf("extrude 4 (0, 0) (0, 10) (10, 10) (10, 0)\nextrude 4 (0, 0) (10, 0) (10, 10) (0, 10)");
    expect(facesPointOut(three.solids[0]!)).toBe(true);
    expect(facesPointOut(three.solids[1]!)).toBe(true);
  });

  it("draws the nearer of two overlapping boxes last", () => {
    // The near box is written first, so only sorting puts it on top.
    const { svg } = still(read("view 3d\ncamera 0 10\nbox 10 at (0, 0, 0) red opacity 0.9\nbox 10 at (2, 30, 2) blue"));
    const polygons = svg.match(/<polygon[^>]*>/g)!;
    const near = polygons.map((p, k) => (p.includes('fill-opacity="0.9"') ? k : -1)).filter((k) => k >= 0);
    const far = polygons.map((p, k) => (p.includes("fill-opacity") ? -1 : k)).filter((k) => k >= 0);
    expect(near.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    expect(Math.min(...near)).toBeGreaterThan(Math.max(...far));
  });

  it("draws an isometric camera without perspective, the same every time", () => {
    const text = "view 3d iso\nbox 10\nsphere 4 at (0, 0, 10) green\norbit 6s";
    const three = threeOf(text);
    expect(three.iso).toBe(true);
    expect(three.camera.yaw).toBe(45);
    expect(three.orbit).toBe(6);
    expect(still(read(text)).svg).toBe(still(read(text)).svg);
  });
});

describe("views like a technical drawing", () => {
  // A tall block in front of a low one: from the front, the low block's top edge is hidden.
  const STEPPED = "views front top right\nbox 40 10 20 at (0, -5, 10)\nbox 40 10 10 at (0, 5, 5)";

  it("dashes the edge hidden behind the front of a stepped block", () => {
    const three = threeOf(STEPPED);
    const front = viewSegments(three, { yaw: 0, pitch: 0 });
    const hidden = front.filter((s) => s.hidden);
    expect(hidden.length).toBeGreaterThan(0);
    for (const s of hidden) {
      expect(s.from[1]).toBeCloseTo(-10);
      expect(s.to[1]).toBeCloseTo(-10);
    }
    expect(front.filter((s) => !s.hidden).length).toBeGreaterThanOrEqual(4);
    const right = viewSegments(three, { yaw: 90, pitch: 0 });
    expect(right.filter((s) => s.hidden)).toEqual([]);
    expect(right.some((s) => !s.hidden && Math.abs(s.from[1] + 10) < 1e-6 && Math.abs(s.to[1] + 10) < 1e-6)).toBe(true);
  });

  it("lays the views out with their names, hidden lines dashed", () => {
    const { svg } = still(read(STEPPED));
    for (const name of ["Front", "Top", "Right"]) expect(svg).toContain(`>${name}</text>`);
    const front = /<g data-view="front">(.*?)<\/g>/.exec(svg)![1]!;
    expect(front).toContain('stroke-dasharray="4 3"');
    expect(svg).not.toContain("<polygon");
  });

  it("draws a hidden edge once, however many edges fall on it", () => {
    const three = threeOf("views front\nbox 10 at (0, 20, 0)\nbox 30 2 30");
    const hidden = viewSegments(three, { yaw: 0, pitch: 0 }).filter((s) => s.hidden);
    expect(hidden.length).toBe(4);
  });

  it("draws a cylinder's outline from the side and a circle from the end", () => {
    const three = threeOf("views front top\ncylinder 10 30");
    const front = viewSegments(three, { yaw: 0, pitch: 0 }).filter((s) => !s.hidden);
    const xs = front.flatMap((s) => [s.from[0], s.to[0]]);
    expect(Math.max(...xs)).toBeCloseTo(10);
    expect(Math.min(...xs)).toBeCloseTo(-10);
    const top = viewSegments(three, { yaw: 0, pitch: 90 }).filter((s) => !s.hidden);
    expect(top.length).toBe(16); // the top cap's edge, in 16 pieces
  });
});

describe("turning", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("turns by dragging and with the arrow keys", () => {
    const start = { yaw: 30, pitch: 20 };
    expect(dragCamera(start, 20, 10)).toEqual({ yaw: 20, pitch: 25 });
    expect(dragCamera(start, 0, 1000).pitch).toBe(89);
    expect(keyCamera(start, "ArrowLeft")).toEqual({ yaw: 45, pitch: 20 });
    expect(keyCamera(start, "ArrowRight")).toEqual({ yaw: 15, pitch: 20 });
    expect(keyCamera({ yaw: 0, pitch: 85 }, "ArrowDown")!.pitch).toBe(89);
    expect(keyCamera(start, "Enter")).toBeUndefined();
  });

  it("goes once round in an orbit, and not at all under reduced motion", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const drawn: number[] = [];
    runOrbit(
      { yaw: 0, pitch: 20 },
      4,
      true,
      () => true,
      (c) => drawn.push(c.yaw),
    );
    expect(frames.length).toBe(0);
    runOrbit(
      { yaw: 0, pitch: 20 },
      4,
      false,
      () => true,
      (c) => drawn.push(c.yaw),
    );
    for (const t of [0, 1000, 2000, 5000, 6000]) frames.shift()?.(t);
    expect(drawn).toEqual([0, 90, 180, 360]);
    expect(frames.length).toBe(0);
    expect(orbitCamera({ yaw: 10, pitch: 5 }, 1, 4)).toEqual({
      yaw: 100,
      pitch: 5,
    });
  });

  it("waits while an orbit is off screen, then goes on from where it was", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    const drawn: number[] = [];
    const shown = [true, false, true, true];
    runOrbit(
      { yaw: 0, pitch: 20 },
      4,
      false,
      () => shown[0]!,
      (c) => drawn.push(c.yaw),
    );
    for (const t of [0, 1000, 2000, 3000]) {
      frames.shift()!(t);
      shown.shift();
    }
    // Hidden from 0 to 1 s: that second doesn't count.
    expect(drawn).toEqual([0, 90, 180]);
    expect(frames.length).toBe(1);
    expect(still(read("box 10\ncamera 10 20\norbit")).svg).toBe(still(read("box 10\ncamera 10 20")).svg);
  });

  it("keeps the title as the picture's name, and describes how to turn it", () => {
    const attributes = new Map<string, string>();
    const added: { id: string; textContent: string }[] = [];
    const svg = {
      ownerDocument: { createElementNS: () => ({ id: "", textContent: "" }) },
      prepend: (child: { id: string; textContent: string }) => added.push(child),
      setAttribute: (key: string, value: string) => attributes.set(key, value),
      style: {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const host = { querySelector: (selector: string) => (selector === "svg" ? svg : {}) } as unknown as Element;
    const turning = turnThree(host, threeOf("box 10"), 200, 120, LIGHT, "sans-serif", true, () => true);
    expect(turning).toBeDefined();
    expect(attributes.has("aria-label")).toBe(false);
    expect(added[0]!.textContent).toBe(TURN_HINT);
    expect(attributes.get("aria-describedby")).toBe(added[0]!.id);
    expect(attributes.get("tabindex")).toBe("0");
    expect(still(read("title: A cube\nbox 10")).svg).toContain("<title>A cube</title>");
  });
});

describe("3D lines among the rest", () => {
  it("keeps a def named after a 3D word a def", () => {
    for (const word of ["box", "plane", "label"]) {
      const text = `def ${word} $name:\n  rect 40 20\n  text "$name"\napi = ${word} "API" at (50, 50)`;
      const scene = read(text);
      expect(scene.problems, word).toEqual([]);
      expect(scene.three, word).toBeUndefined();
      expect(still(scene).svg).toBe(still(read(text.replaceAll(word, "part"))).svg);
    }
  });

  it("refuses a named solid, a solid in a def, and a 3D point in a flat shape", () => {
    expect(read('a = box 20 "A"').problems[0]!.message).toBe("3D shapes can't be named yet");
    expect(read("def part:\n  box 10\np = part").problems[0]!.message).toBe("3D shapes can't be inside a def yet");
    const flat = read("circle 3 at (1, 2, 3)\nmove a to (1, 2, 3)");
    expect(flat.items).toEqual([]);
    expect(flat.problems.map((p) => p.message)).toEqual(["a point is two numbers here: (x, y)", "a point is two numbers here: (x, y)"]);
    expect(read("mesh (0, 0, 0) (1, 0, 0) (0, 1, 0) faces (0, 1)").problems[0]!.message).toBe('"(0, 1)" can\'t be read in a 3D shape');
  });
});

describe("3D limits and hostile text", () => {
  it("caps solids, faces and meshes", () => {
    const many = read(Array.from({ length: LIMITS_3D.solids + 1 }, () => "box 1").join("\n"));
    expect(many.three!.solids.length).toBe(LIMITS_3D.solids);
    expect(many.problems[0]!.message).toMatch(/at most 40 3D shapes/);
    const spheres = read(Array.from({ length: 12 }, () => "sphere 1").join("\n"));
    expect(spheres.problems[0]!.message).toMatch(/faces/);
    const pts = Array.from({ length: LIMITS_3D.meshPoints + 1 }, (_, k) => `(${k}, 0, 1)`).join(" ");
    expect(read(`mesh ${pts} faces (0, 1, 2)`).problems[0]!.message).toMatch(/at most 60 points/);
    expect(read("mesh (0, 0, 0) (1, 0, 0) (0, 1, 0) faces (0, 1, 9)").problems[0]!.message).toMatch(/by number/);
    expect(read("mesh (0, 0, 0) (1, 0, 0) (0, 1, 0) faces (0, 0, 1)").problems[0]!.message).toMatch(/each once/);
  });

  it("refuses sizes, points and lines it can't use", () => {
    for (const text of [
      "box 0",
      "sphere -2",
      "box 2000",
      "box 1 at (5000, 0, 0)",
      "cone 1 1 axis w",
      "extrude 5 (0, 0) (1, 1) (2, 2)",
      "extrude 5 (0, 0) (1, 0)",
      "view 2d",
      "views front sideways",
      "camera 10",
      "camera 0 120",
      "orbit 0.5s",
      "orbit 1000s",
      "label (1, 2, 3)",
      "box 1 (1, 2, 3, 4)",
    ]) {
      const scene = read(text);
      expect(scene.problems.length, text).toBe(1);
      expect(scene.three?.solids.length ?? 0, text).toBe(0);
    }
  });

  it("escapes 3D labels: nothing written becomes markup", () => {
    const { svg } = still(read('box 10 "<script>alert(1)</script>"\nlabel "<img src=x onerror=alert(1)>" at (0, 0, 9)'));
    expect(svg).not.toMatch(/<script|<img/);
    expect(svg).toContain("&#60;img");
  });

  it("never throws on random 3D text, and never draws NaN", () => {
    const words = [
      "box",
      "sphere",
      "cylinder",
      "cone",
      "plane",
      "extrude",
      "mesh",
      "faces",
      "view",
      "3d",
      "iso",
      "views",
      "front",
      "top",
      "right",
      "camera",
      "orbit",
      "label",
      "at",
      "axis",
      "x",
      "(1, 2, 3)",
      "(0, 1, 2)",
      "(4, 5)",
      "(0, 0, 0)",
      "5",
      "-3",
      "0",
      "2s",
      '"A"',
      "red",
      "=",
      "a",
      "\n",
    ];
    let seed = 11;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 300; k++) {
      const text = Array.from({ length: 30 }, () => words[Math.floor(rand() * words.length)]).join(" ");
      const { svg } = still(read(text));
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
  });

  it("draws a typical scene quickly", () => {
    const turnable =
      'view 3d\nbox 40 30 10\ncylinder 6 30 at (0, 0, 20)\nsphere 8 at (20, 0, 20) red\ncone 6 12 at (-20, 0, 20) green\nlabel "Top" at (0, 0, 35)';
    const views = "views front top right iso\nbox 40 30 10\ncylinder 6 30 at (0, 0, 20)\nsphere 8 at (20, 0, 20)\ncone 6 12 at (-20, 0, 20)";
    for (const text of [turnable, views]) {
      still(read(text));
      const t0 = performance.now();
      still(read(text));
      // 50 ms is the aim; the slack is for a busy machine running the tests.
      expect(performance.now() - t0).toBeLessThan(150);
    }
  });

  it("draws views of fewer faces, in bounded time however they overlap", () => {
    expect(read("views front\n" + Array.from({ length: 4 }, () => "sphere 5").join("\n")).problems[0]!.message).toMatch(
      /at most 500 3D faces in views/,
    );
    expect(read(Array.from({ length: 4 }, () => "sphere 5").join("\n") + "\nviews front").problems[0]!.message).toMatch(/at most 500 faces/);
    // A strip of 58 triangles zig-zagging, repeated a little apart: every edge passes behind every face.
    const pts = Array.from({ length: 60 }, (_, k) => `(${k}, ${k % 2 ? 5 : 0}, ${(k * 7) % 13})`).join(" ");
    const faces = Array.from({ length: 58 }, (_, k) => `(${k}, ${k + 1}, ${k + 2})`).join(" ");
    const scene = read(`views front top right iso\nrepeat $k 0..7:\n  mesh ${pts} faces ${faces} at ($k, $k, 0)`);
    expect(scene.three!.faces).toBe(464);
    const t0 = performance.now();
    const { svg } = still(scene);
    expect(performance.now() - t0).toBeLessThan(300);
    expect(svg).toContain('data-view="iso"');
  });

  it("bounds the work and the drawing of many views of tangled meshes", () => {
    let seed = 5;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const meshes = Array.from({ length: 6 }, () => {
      const pts = Array.from(
        { length: 60 },
        () => `(${Math.round(rand() * 100 - 50)}, ${Math.round(rand() * 100 - 50)}, ${Math.round(rand() * 100 - 50)})`,
      );
      const faces = Array.from({ length: 80 }, () => {
        const a = Math.floor(rand() * 60);
        return `(${a}, ${(a + 1 + Math.floor(rand() * 29)) % 60}, ${(a + 30 + Math.floor(rand() * 29)) % 60})`;
      });
      return `mesh ${pts.join(" ")} faces ${faces.join(" ")}`;
    });
    const scene = read(`size 600 400\nviews front top right left back bottom iso\n${meshes.join("\n")}`);
    expect(scene.problems).toEqual([]);
    expect(scene.three!.faces).toBe(480);
    const t0 = performance.now();
    const { svg } = still(scene);
    expect(performance.now() - t0).toBeLessThan(150);
    expect(svg.length).toBeLessThan(300_000);
  });

  it("is taught in the help", () => {
    for (const word of [
      "view 3d",
      "views front top right iso",
      "box",
      "sphere",
      "cylinder",
      "cone",
      "plane",
      "extrude",
      "mesh",
      "orbit",
      "camera",
      "label",
      "no labels",
    ]) {
      expect(SKETCH_HELP).toContain(word);
    }
  });
});
