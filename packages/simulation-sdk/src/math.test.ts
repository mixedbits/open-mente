import { expect, test } from "vitest";
import { randomStream } from "./index.ts";
import { bernoulli, integrate, monteCarlo, normal, sample, summarize, uniform } from "./math.ts";

test("sampling draws distinct positions without modifying a frozen input", () => {
  const source = Object.freeze([1, 2, 3, 4]);
  const random = randomStream(42);
  expect(sample(random.next, source, 0)).toEqual([]);
  const draw = sample(random.next, source, 4);
  expect(draw).toEqual(sample(randomStream(42).next, source, 4));
  expect(draw.sort()).toEqual(source);
  expect(sample(() => 0, ["a", "a"], 2)).toEqual(["a", "a"]);
  for (const n of [-1, 0.5, 5]) expect(() => sample(random.next, source, n)).toThrow();
});

test("uniform and Bernoulli include zero and handle both probability endpoints", () => {
  expect(uniform(() => 0, -3, 2)).toBe(-3);
  expect(uniform(() => 0.5, -3, 2)).toBe(-0.5);
  expect(bernoulli(() => 0, 0)).toBe(0);
  expect(bernoulli(() => 0.9999, 1)).toBe(1);
  expect(bernoulli(() => 0.5, 0.5)).toBe(0);
});

test("normal draws resume with only the stream seed", () => {
  const random = randomStream(11);
  normal(random.next);
  const restored = randomStream(random.snapshot());
  expect(normal(restored.next)).toBe(normal(random.next));
  expect(normal(() => 0, 12, 3)).toBe(12);
});

test("one-pass sample variance and standard error tolerate large offsets", () => {
  const base = 1e16;
  expect(summarize([base, base + 2, base + 4])).toEqual({
    count: 3,
    min: base,
    max: base + 4,
    mean: base + 2,
    sampleVariance: 4,
    standardError: Math.sqrt(4 / 3),
  });
  expect(summarize([7])).toMatchObject({ mean: 7, sampleVariance: null, standardError: null });
});

test("seeded trials recover known distribution moments", () => {
  const r = randomStream(100);
  const coin = monteCarlo(r.next, 20000, (random) => bernoulli(random, 0.25));
  expect(Math.abs(coin.mean - 0.25)).toBeLessThan(0.015);
  const heights = monteCarlo(r.next, 20000, (random) => normal(random, 10, 2));
  expect(Math.abs(heights.mean - 10)).toBeLessThan(0.05);
  expect(Math.abs(heights.sampleVariance! - 4)).toBeLessThan(0.16);
});

test("a dropped ball follows the analytical constant-acceleration trajectory", () => {
  const start = Object.freeze({ position: 30, velocity: 0 });
  const after = integrate(start, () => -9.81, 2, 100);
  expect(after.position).toBeCloseTo(30 - 9.81 * 2, 10);
  expect(after.velocity).toBeCloseTo(-9.81 * 2, 10);
});

test("a spring converges to the analytical quarter-period and resumes in two halves", () => {
  // Unit mass, spring constant 4. Position cos(2t), velocity -2 sin(2t).
  const start = { position: 1, velocity: 0 },
    spring = (x: number) => -4 * x;
  const quarter = Math.PI / 4;
  const coarse = integrate(start, spring, quarter, 16);
  const fine = integrate(start, spring, quarter, 128);
  expect(Math.abs(fine.position)).toBeLessThan(Math.abs(coarse.position) / 60);
  expect(fine.velocity).toBeCloseTo(-2, 4);
  const midpoint = integrate(start, spring, quarter / 2, 64);
  expect(integrate(midpoint, spring, quarter / 2, 64)).toEqual(fine);
});

test("reject invalid streams, ranges, counts and non-finite observations", () => {
  for (const n of [NaN, Infinity, -1, 1]) expect(() => uniform(() => n)).toThrow();
  expect(() => uniform(() => 0, 2, 1)).toThrow();
  expect(() => normal(() => 0, 0, 0)).toThrow();
  expect(() => bernoulli(() => 0, 1.1)).toThrow();
  expect(() => summarize([])).toThrow();
  expect(() => summarize([1, NaN])).toThrow();
  const state = { position: 0, velocity: 1 };
  for (const n of [0, -1, 1.5, 1_000_001, Infinity]) {
    expect(() =>
      monteCarlo(
        () => 0,
        n,
        () => 0,
      ),
    ).toThrow();
    expect(() => integrate(state, () => 0, 1, n)).toThrow();
  }
  expect(() => integrate(state, () => NaN, 1, 1)).toThrow();
  expect(() => integrate(state, () => 0, 0, 1)).toThrow();
});
