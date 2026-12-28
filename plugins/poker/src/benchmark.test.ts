import { expect, test } from "vitest";
import { interval95, mean, meanSE, pairedSE, t95 } from "./benchmark.ts";

test("Student t critical values use degrees of freedom and cap large samples at 30", () => {
  expect(t95(1)).toBe(12.706);
  expect(t95(2)).toBe(4.303);
  expect(t95(7)).toBe(2.365);
  expect(t95(30)).toBe(2.042);
  expect(t95(31)).toBe(2.042);
  for (const bad of [0, -1, 1.5, Number.NaN]) expect(() => t95(bad)).toThrow();
});

test("intervals use the normal value without degrees of freedom and Student t with them", () => {
  expect(interval95(2, 0.5, null)).toEqual([2 - 1.96 * 0.5, 2 + 1.96 * 0.5]);
  expect(interval95(2, 0.5, 2)).toEqual([2 - 4.303 * 0.5, 2 + 4.303 * 0.5]);
  expect(interval95(2, 0.5, 7)).toEqual([2 - 2.365 * 0.5, 2 + 2.365 * 0.5]);
  expect(interval95(2, null, 2)).toBeNull();
});

test("the standard error across blocks is the sample standard deviation over the square root of the count", () => {
  expect(mean([1, 3, 5])).toBe(3);
  expect(meanSE([1, 3, 5])).toBeCloseTo(2 / Math.sqrt(3), 12);
  expect(meanSE([4, 4, 4])).toBe(0);
  expect(meanSE([7])).toBeNull();
  expect(meanSE([1, 3, 5], 3)).toBeCloseTo(2 / Math.sqrt(3), 12);
});

test("paired standard error agrees with per-hand differences and rejects too few observations", () => {
  const diffs = [1, -1, 3, 5];
  const total = diffs.reduce((sum, x) => sum + x, 0);
  const squares = diffs.reduce((sum, x) => sum + x * x, 0);
  const center = total / diffs.length;
  const expected = Math.sqrt(diffs.reduce((sum, x) => sum + (x - center) ** 2, 0) / (diffs.length * (diffs.length - 1)));
  expect(pairedSE(total, squares, diffs.length)).toBeCloseTo(expected, 12);
  expect(pairedSE(0, 0, 2)).toBe(0);
  expect(() => pairedSE(1, 1, 1)).toThrow();
  expect(() => pairedSE(1, 1, 2.5)).toThrow();
});
