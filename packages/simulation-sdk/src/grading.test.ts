import { expect, test } from "vitest";
import { numeric, oneOf } from "./grading.ts";

test("absolute tolerances include both bounds and support exact targets", () => {
  expect(numeric(1.1, 1, 0.1)).toBe(1);
  expect(numeric(0.7, 0.8, 0.1)).toBe(1);
  expect(numeric(1e16 + 4, 1e16, 3)).toBe(0);
  expect(numeric(1025.7, 1025.6, 0.1)).toBe(1);
  expect(numeric(101325.1, 101325, 0.1)).toBe(1);
  expect(numeric(-0.1, 0.2, 0.3)).toBe(1);
  expect(numeric(-0.23, 0.18, 0.41)).toBe(1);
  expect(numeric(101325.1001, 101325, 0.1)).toBe(0);
  expect(numeric(0.9, 1, 0.1)).toBe(1);
  expect(numeric(-1.101, -1, 0.1)).toBe(0);
  expect(numeric(0, 0)).toBe(1);
  expect(numeric(Number.EPSILON, 0)).toBe(0);
  for (const given of [NaN, Infinity, "0", null, [], {}, false]) expect(numeric(given, 0)).toBeNull();
  for (const bad of [NaN, Infinity, -0.01]) expect(() => numeric(1, 1, bad)).toThrow();
  expect(() => numeric(1, NaN)).toThrow();
});

test("plugins supply canonical equivalent outcomes", () => {
  const wins = ["mate-a", "mate-b"];
  for (const id of wins) expect(oneOf(id, wins)).toBe(1);
  expect(oneOf("draw", wins)).toBe(0);
  expect(oneOf("constructor", wins)).toBe(0);
  expect(oneOf("MATE-A", wins)).toBe(0);
  expect(oneOf(1, ["1"])).toBeNull();
  expect(() => oneOf("a", [])).toThrow();
});
