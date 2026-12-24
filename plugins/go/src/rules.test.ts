import { test, expect } from "vitest";
import { current, read, play, turn, at, ended } from "./rules.ts";
import { draw, blockOf } from "./board.ts";
import { answer } from "./answer.ts";

const block = "kind: go.board\n";
const ko = block + "black: B3 C2 D3\nwhite: C3 B4 D4 C5\nmoves: C4";
test("captures a chain and branches before the capture", () => {
  const g = read(block + "black: C4 D3 E3 F4 D5\nwhite: D4 E4\nmoves: E5 PASS");
  expect(current(g).size).toBe(6);
  expect(current(play(at(g, 0), "A1")).has("D4")).toBe(true);
  expect(ended(play(g, "PASS"))).toBe(true);
});
test("ko and positional repetition survive restoring a line", () => {
  for (const rules of ["simple", "positional"]) {
    const g = read(blockOf(read(ko + "\nrules: " + rules)));
    expect(() => play(g, "C3")).toThrow(/Ko/);
    expect(play(play(play(g, "G7"), "G8"), "C3").moves.length).toBe(4);
    const cycle =
      block +
      "size: 13\nrules: " +
      rules +
      "\nblack: B3 C2 D3 G3 F4 H4 G5 K3 L2 M3\nwhite: C3 B4 D4 C5 F3 G2 H3 L3 K4 M4 L5\nmoves: C4 G4 L4 C3 G3 L3";
    if (rules === "simple") expect(read(cycle).moves).toHaveLength(6);
    else expect(() => read(cycle)).toThrow(/Move 6. Ko/);
  }
});
test.each([9, 13, 19])("draw and restore %i", (size) => {
  const g = read(block + "size: " + size + "\nhandicap: 2\nblack: C3 G7");
  expect(turn(g)).toBe("white");
  expect(read(blockOf(g))).toEqual(g);
  expect(Object.keys(draw(g).places!)).toHaveLength(size * size);
});
test.each([
  "black: A1 A1",
  "moves: I3",
  "moves: A1 A1",
  "black: A1\nwhite: B1 A2",
  "white: A2 B1\nmoves: A1",
  "moves: PASS PASS A1",
  "mark: <svg>",
  "__proto__: A1",
  "size: 15",
  "moves: " + "A".repeat(4000),
])("refuses invalid input %#", (row) => {
  expect(() => read(block + row)).toThrow();
});
test("checks only Go boards in a lesson", async () => {
  const check = (text: string) => answer({ id: 1, method: "check", place: "lesson", text });
  expect(await check("Example\n```interactive\n" + ko + "\n```")).toEqual({ ok: true });
  expect(await check(ko + " C3")).toMatchObject({ ok: false });
});
test("dense marked still fits the host", async () => {
  const all = [..."ABCDEFGHJKLMNOPQRST"].flatMap((x) => Array.from({ length: 19 }, (_, i) => x + (i + 1))).slice(1);
  const text = block + "size: 19\nblack: " + all.join(" ") + "\nmark: " + all.slice(0, 16).join(" ");
  expect(read(blockOf(read(text))).mark).toHaveLength(16);
  const result = (await answer({ method: "still", kind: "board", id: 1, description: { block: text } })) as { svg: string };
  expect(result.svg.length).toBeLessThan(60000);
  expect(Buffer.byteLength(JSON.stringify({ id: 1, result }))).toBeLessThan(65536);
});
