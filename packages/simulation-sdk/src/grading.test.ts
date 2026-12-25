import { expect, test } from "vitest";
import { numeric, oneOf, sequence, weighted } from "./grading.ts";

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

test("any complete path earns full credit, with no prefix credit by default", () => {
  const paths = [
    ["left", "up"],
    ["up", "left", "down"],
  ] as const;
  for (const path of paths) expect(sequence(path, paths)).toBe(1);
  expect(sequence(["left"], paths)).toBe(0);
  expect(sequence(["left", "up", "extra"], paths)).toBe(0);
  expect(sequence(["left", "up", "extra"], paths, true)).toBe(2 / 3);
  expect(sequence(["up", "wrong", "down"], paths, true)).toBe(1 / 3);
  expect(sequence(["left"], paths, true)).toBe(0.5);
  expect(sequence(["down"], paths, true)).toBe(0);
});

test("empty, malformed and oversized responses are left ungraded", () => {
  const path = Array(256).fill("a".repeat(128));
  expect(sequence(path, [path])).toBe(1);
  for (const bad of [null, [], [""], [1], ["a".repeat(129)], Array(1), [...path, "x"], "a"])
    expect(sequence(bad, [path])).toBeNull();
  expect(() => sequence(path, Array(65).fill(path))).toThrow();
  expect(() => sequence(path, [path, []])).toThrow();
});

test("weighted rubrics preserve fractional credit without returning private criteria", () => {
  const check = (choice: unknown, value: unknown) =>
    weighted([
      { weight: 3, score: oneOf(choice, ["east", "west"]) },
      { weight: 1, score: numeric(value, 8, 0.1) },
    ]);
  expect(check("east", 8)).toBe(1);
  expect(check("west", 5)).toBe(0.75);
  expect(check("south", 8)).toBe(0.25);
  expect(check("south", 5)).toBe(0);
  expect(check("east", "8")).toBeNull();
  expect(
    weighted([
      { weight: 2, score: 0.5 },
      { weight: 3, score: 1 },
    ]),
  ).toBe(0.8);
  expect(weighted([{ weight: Number.MIN_VALUE, score: 0.5 }])).toBe(0.5);
  expect(() => weighted([])).toThrow();
  for (const weight of [-1, 0, Infinity, NaN]) expect(() => weighted([{ weight, score: 1 }])).toThrow();
  for (const score of [-0.1, 1.1, NaN]) expect(() => weighted([{ weight: 1, score }])).toThrow();
});

test("integer rubrics at the host's 80% threshold pass regardless of order", () => {
  for (const [a, b, c] of [
    [2, 10, 3],
    [1, 7, 2],
  ] as const) {
    const parts = [
      { weight: a, score: 1 },
      { weight: b, score: 1 },
      { weight: c, score: 0 },
    ];
    expect(weighted(parts)).toBe(0.8);
    expect(weighted(parts.reverse())).toBe(0.8);
  }
  expect(
    weighted([
      { score: 1, weight: Number.MAX_VALUE },
      { score: 0, weight: Number.MAX_VALUE },
    ]),
  ).toBe(0.5);
  expect(() =>
    weighted([
      { score: null, weight: 1 },
      { score: 1, weight: 0 },
    ]),
  ).toThrow();
});

test("decimal weights reach the 80% they stand for", () => {
  for (const [a, b, wrong] of [[0.1, 0.7, 0.2], [0.7, 0.1, 0.2], [0.35, 0.45, 0.2]] as const)
    expect(weighted([{ weight: a, score: 1 }, { weight: b, score: 1 }, { weight: wrong, score: 0 }])).toBeGreaterThanOrEqual(0.8);
  expect(weighted([{ weight: 0.79, score: 1 }, { weight: 0.21, score: 0 }])).toBeLessThan(0.8);
});
