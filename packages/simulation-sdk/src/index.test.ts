import { expect, test } from "vitest";
import { randomStream, replay } from "./index.ts";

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
