import { expect, test } from "vitest";
import { randomStream, replay, simulation } from "./index.ts";

test("recorded frames keep the existing Poker save and clamp navigation", () => {
  const cursor = replay(3, { step: 1 });
  expect(cursor.index).toBe(1);
  cursor.redo();
  cursor.redo();
  expect(cursor.snapshot()).toEqual({ step: 2 });
  expect(cursor.canRedo).toBe(false);
  cursor.undo();
  expect(cursor.index).toBe(1);
  cursor.reset();
  cursor.undo();
  expect(cursor.canUndo).toBe(false);
  expect(cursor.index).toBe(0);
  for (const step of [null, -1, 0.2, 3, "1", Infinity]) expect(replay(3, { step }).index).toBe(0);
  expect(() => replay(0)).toThrow();
});

test("sampling resumes from an unsigned 32-bit state", () => {
  const r = randomStream(0);
  expect(r.next()).toBe(1013904223 / 2 ** 32);
  const copy = randomStream(r.snapshot());
  expect(copy.next()).toEqual(r.next());
  for (const seed of [-1, 2 ** 32, NaN, 0.01]) expect(() => randomStream(seed)).toThrow();
});

function dice() {
  return simulation(
    {
      key: "statistics/dice/v1",
      initial: { total: 0 },
      advance(state, action, random) {
        const roll = random();
        if (action !== "d6" && action !== "d10") return undefined;
        state.total += 1 + Math.floor(roll * (action === "d6" ? 6 : 10));
        return state;
      },
    },
    42,
  );
}

test("save midway, restore, redo or branch and reproduce the next random draw", () => {
  const a = dice(),
    b = dice();
  a.step("d6");
  const first = a.state;
  a.step("d6");
  const second = a.state;
  a.undo();
  expect(a.state).toEqual(first);
  const save = JSON.parse(JSON.stringify(a.snapshot()));
  expect(b.restore(save)).toBe(true);
  expect(b.state).toEqual(first);
  expect(b.canRedo).toBe(true);
  b.redo();
  expect(b.state).toEqual(second);
  a.redo();
  a.step("d10");
  b.step("d10");
  expect(b.state).toEqual(a.state);
  b.undo();
  b.undo();
  expect(b.step("bad")).toBe(false);
  expect(b.canRedo).toBe(true);
  b.step("d10");
  expect(b.canRedo).toBe(false);
  a.reset();
  expect(a.canUndo || a.canRedo).toBe(false);
  a.step("d6");
  a.step("d10");
  expect(b.state).toEqual(a.state);
  expect(b.snapshot().actions).toEqual(["d6", "d10"]);
});

test("bad saves fail atomically, even if an invalid action follows the cursor", () => {
  const run = dice();
  run.step("d6");
  const before = run.snapshot();
  for (const change of [
    { version: 2 },
    { key: "other" },
    { seed: 7 },
    { step: -1 },
    { step: 2 },
    { step: 0.1 },
    { actions: ["d6", "invalid"] },
    { actions: [null] },
    { actions: Array(257).fill("d6") },
  ]) {
    expect(run.restore({ ...before, ...change })).toBe(false);
    expect(run.snapshot()).toEqual(before);
  }
  expect(run.restore(Object.create(before))).toBe(false);
  expect(run.restore(null)).toBe(false);
  run.snapshot().actions.push("bad");
  run.state.total = 99;
  expect(run.snapshot()).toEqual(before);
  expect(run.state.total).toBeLessThan(7);
});

test("limits bound action length and replay work", () => {
  let calls = 0;
  const run = simulation(
    {
      key: "counter",
      initial: 0,
      advance: (n) => {
        calls++;
        return n + 1;
      },
    },
    0,
  );
  expect(run.step("\n".repeat(65))).toBe(false);
  expect(run.step("a".repeat(129))).toBe(false);
  for (let i = 0; i < 256; i++) expect(run.step("a".repeat(128))).toBe(true);
  expect(run.step("next")).toBe(false);
  expect(calls).toBe(256);
  expect(JSON.stringify(run.snapshot()).length).toBeLessThan(40000);
  expect(run.restore(run.snapshot())).toBe(true);
  run.undo();
  expect(run.step("branch")).toBe(true);
  expect(run.state).toBe(256);
});

test("seeking uses zero-based steps and ignores out-of-range or fractional input", () => {
  const cursor = replay(4);
  expect(cursor.length).toBe(4);
  cursor.seek(3);
  expect(cursor.canRedo).toBe(false);
  for (const invalid of [-1, 4, 1.5, NaN, Infinity]) cursor.seek(invalid);
  expect(cursor.snapshot()).toEqual({ step: 3 });
  cursor.seek(0);
  expect(cursor.canUndo).toBe(false);
});

test("neighboring seeds start differently", () => {
  const faces = Array(6).fill(0);
  for (let seed = 0; seed < 600; seed++) {
    const run = simulation({ key: "die", initial: 0, advance: (_, __, random) => 1 + Math.floor(random() * 6) }, seed);
    run.step("roll");
    faces[run.state - 1]++;
  }
  for (const count of faces) expect(count).toBeGreaterThan(70);
});
