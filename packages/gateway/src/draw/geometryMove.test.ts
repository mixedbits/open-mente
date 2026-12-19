import { describe, expect, it } from "vitest";
import { geometryToMove, parseGeometry, readFrame, readMoves } from "./geometry.ts";

const near = (p: [number, number] | undefined, q: [number, number]) => {
  expect(p).toBeDefined();
  expect(p![0]).toBeCloseTo(q[0], 6);
  expect(p![1]).toBeCloseTo(q[1], 6);
};

const TRIANGLE = ["A = (0, 0)", "B = (4, 0)", "C = (0, 3)", "polygon A B C", "side A B: 4 cm", "side A C: b", "angle A B C: 37°", "right angle B A C", "text (1, 1): area 6 cm²"].join("\n");

/** The dots the figure draws for its points, on the page. */
const dots = (svg: string) => [...svg.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="[\d.]+" class="p"/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe("figures to move (GM4)", () => {
  it("gives a plane figure's points given by coordinates, where each is drawn on the page", () => {
    const { drawing, movable } = geometryToMove(`${TRIANGLE}\nM = midpoint A B\nH = (2, 2) hidden`);
    expect(movable!.points.map((p) => p.name)).toEqual(["A", "B", "C"]);
    const drawn = dots(drawing!.svg);
    for (const p of movable!.points) {
      expect(drawn).toContainEqual(p.page);
      expect(p.page[0]).toBeCloseTo(movable!.x0 + p.at[0] * movable!.scale, 1);
      expect(p.page[1]).toBeCloseTo(movable!.y0 - p.at[1] * movable!.scale, 1);
    }
    // Under a title, the figure is lower on the page.
    const titled = geometryToMove(`title: A right triangle\n${TRIANGLE}`).movable!;
    expect(titled.points[0]!.page[1]).toBeCloseTo(movable!.points[0]!.page[1] + 36, 1);
    // About 50 steps across: 0.05 for a figure 4 across, 0.1 for one 10 across.
    expect(movable!.step).toBe(0.05);
    expect(geometryToMove("A = (0, 0)\nB = (10, 0)\nsegment A B").movable!.step).toBe(0.1);
  });

  it("has nothing to move in solids, nets, or a figure with only constructed points", () => {
    expect(geometryToMove("box 5 by 3 by 2 cm").movable).toBeNull();
    expect(geometryToMove("net cube 2 cm").movable).toBeNull();
    expect(geometryToMove("O = (0, 0) hidden\nregular 6 centre O radius 3").movable).toBeNull();
    expect(geometryToMove("<script>").drawing).toBeNull();
  });

  it("redraws a moved figure with the points built from the moved one following", () => {
    const block = ["A = (0, 0)", "B = (4, 0)", "C = (1, 3)", "D = (4, 4)", "M = midpoint A B", "F = foot C on A B", "P = intersection A C and B D", "R = reflect C over A B", "polygon A B C"].join("\n");
    const fig = parseGeometry(block, new Map([["A", [2, -2]]]))!;
    near(fig.points.get("A"), [2, -2]);
    near(fig.points.get("M"), [3, -1]);
    near(fig.points.get("F"), [4, 0]);
    near(fig.points.get("R"), [7, -3]);
    // A C goes from (2, -2) through (1, 3); B D is the line x = 4.
    near(fig.points.get("P"), [4, -12]);
    // A built point can't be moved: it is where its construction puts it.
    near(parseGeometry(block, new Map([["M", [9, 9]]]))!.points.get("M"), [2, 0]);
  });

  it("keeps the frame it was first drawn in while moving, so the figure doesn't jump", () => {
    const first = geometryToMove(TRIANGLE);
    const moves = readMoves("C:3,9");
    const kept = geometryToMove(TRIANGLE, moves, first.movable!.frame);
    expect(kept.drawing!.width).toBe(first.drawing!.width);
    expect(kept.drawing!.height).toBe(first.drawing!.height);
    expect(kept.movable!.frame).toEqual(first.movable!.frame);
    expect(kept.movable!.scale).toBe(first.movable!.scale);
    // A point not moved stays where it was on the page.
    expect(kept.movable!.points.find((p) => p.name === "B")!.page).toEqual(first.movable!.points.find((p) => p.name === "B")!.page);
    // Without the frame, it would be drawn to fit, at another scale.
    expect(geometryToMove(TRIANGLE, moves).movable!.scale).not.toBe(first.movable!.scale);
  });

  it("shows lengths and angles measured once moved, and leaves out what is no longer true", () => {
    const still = geometryToMove(TRIANGLE).drawing!;
    expect(still.alt).toContain("AB = 4 cm");
    expect(still.svg).toContain("area 6 cm²");
    expect(still.svg).toContain(">37°<");
    // B moved from (4, 0) to (3, 0): AB is 3 cm; the angle at B, written 37° (36.87° as drawn), turned 8.13° to 45.1°;
    // the right angle at A is still right.
    const moved = geometryToMove(TRIANGLE, readMoves("B:3,0")).drawing!;
    expect(moved.alt).toContain("AB = 3 cm");
    expect(moved.svg).toContain(">45.1°<");
    expect(moved.alt).toContain("a right angle at A");
    // A name stays; a number that isn't a measure (an area) is left out.
    expect(moved.alt).toContain("AC = b");
    expect(moved.svg).not.toContain("area 6");
    // C moved off the y-axis: the angle at A is no longer right, and its mark is gone.
    expect(geometryToMove(TRIANGLE, readMoves("C:1,3")).drawing!.alt).not.toContain("right angle");
    // Equal sides that stop being equal lose their ticks; a radius through a moved point is measured.
    const circle = ["O = (0, 0)", "A = (3, 0)", "circle O through A", "radius O: 3 cm", "segment O A"].join("\n");
    expect(geometryToMove(circle, readMoves("A:0,4")).drawing!.alt).toContain("a radius = 4 cm");
    const kite = ["A = (0, 0)", "B = (2, 0)", "C = (0, 2)", "segment A B", "segment A C", "equal A B, A C"].join("\n");
    expect(geometryToMove(kite).drawing!.alt).toContain("are equal");
    expect(geometryToMove(kite, readMoves("B:3,0")).drawing!.alt).not.toContain("are equal");
  });

  it("keeps the labels of what a move didn't change, and scales the written numbers of what it did", () => {
    const block = ["A = (0, 0)", "B = (4, 0)", "C = (1, 3)", "D = (6, 1)", "polygon A B C", "side A B: 8 cm", "angle B A C: 72°", "segment B D"].join("\n");
    const apart = geometryToMove(block, readMoves("D:6,2")).drawing!;
    expect(apart.alt).toContain("AB = 8 cm");
    expect(apart.alt).toContain("angle BAC = 72°");
    // The side drawn 4 long but labelled 8 cm, made 2 long: 4 cm. The angle at A (71.57° as drawn) opened to 90°: 90.4°.
    const changed = geometryToMove(block, readMoves("B:2,0;C:0,3")).drawing!;
    expect(changed.alt).toContain("AB = 4 cm");
    expect(changed.alt).toContain("angle BAC = 90.4°");
    // A point moved back where it was written: the figure as written, its area text and all.
    const back = geometryToMove(TRIANGLE, readMoves("B:4,0")).drawing!;
    expect(back.svg).toBe(geometryToMove(TRIANGLE).drawing!.svg);
  });

  it("reads only moves and frames within the figure's limits", () => {
    expect([...readMoves("A:1,2;B1:-3.5,0;C':0,0")]).toEqual([["A", [1, 2]], ["B1", [-3.5, 0]], ["C'", [0, 0]]]);
    for (const bad of ["a:1,2", "A:1001,0", "A:1.23456,0", "A:1,2,3", "A:1", "A:x,y", "<script>:1,2", "A:1,2:3", "AB:1,2"]) expect(readMoves(bad).size, bad).toBe(0);
    const many = Array.from({ length: 60 }, (_, i) => `A${i % 10}${i >= 10 ? "'" : ""}:1,1`).join(";");
    expect(readMoves(many).size).toBeLessThanOrEqual(40);
    expect(readFrame("-0.5,-1,4.5,3")).toEqual([-0.5, -1, 4.5, 3]);
    expect(readFrame("5.551115123125783e-17,0,4,3")).toEqual([5.551115123125783e-17, 0, 4, 3]);
    for (const bad of ["", "1,2,3", "0,0,0,0", "4,0,0,3", "0,0,1e400,3", "0,0,20000,3", "0,0,x,3", "0,0,1,0.0001", "0, 0, 1, 1"]) expect(readFrame(bad), bad).toBeNull();
  });
  it("keeps each block's figure as written apart when dragged (GM5)", () => {
    const tri = (c: number) => `A = (0, 0)\nB = (4, 0)\nC = (0, ${c})\npolygon A B C\ntext (1, 1): area 6 cm²`;
    const moves = new Map<string, [number, number]>([["C", [0, 3]]]);
    // C where the first block wrote it: that figure isn't moved, and keeps its text.
    expect(geometryToMove(tri(3), moves).drawing!.svg).toContain("area 6 cm²");
    // The same place in a block that wrote C elsewhere: moved, so the text with a number is left out.
    expect(geometryToMove(tri(5), moves).drawing!.svg).not.toContain("area 6");
    expect(geometryToMove(tri(3), moves).drawing!.svg).toContain("area 6 cm²");
  });
});
