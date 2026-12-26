import { expect, test } from "vitest";
import { randomStream } from "./index.ts";
import { sample } from "./math.ts";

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

test("reject a stream that leaves [0, 1)", () => {
  for (const n of [NaN, Infinity, -1, 1]) expect(() => sample(() => n, [1, 2], 1)).toThrow();
});
