import { expect, test } from "vitest";
import { figureAt } from "./figures.ts";

const adapters = {
  draw: (x: number) => ({ ok: true as const, svg: `<svg><text>${x}</text></svg>` }),
  project: (x: number, step: number) => ({ x, step }),
  describe: ({ x }: { x: number }) => "Position " + x,
};

test("the image, words and view read only the selected frame", () => {
  const frames = [1, 2, 3];
  Object.defineProperty(frames, 2, {
    get() {
      throw Error("future");
    },
  });
  expect(figureAt(frames, 1, adapters)).toEqual({
    still: { svg: "<svg><text>2</text></svg>", words: "Position 2" },
    view: { x: 2, step: 1 },
  });
});

test("invalid positions and incomplete results cannot produce a still", () => {
  for (const step of [-1, 0.1, 1, NaN, Infinity]) expect(() => figureAt([0], step, adapters)).toThrow();
  expect(() => figureAt(Array<number>(1), 0, adapters)).toThrow();
  expect(() => figureAt([0], 0, { ...adapters, draw: () => ({ ok: false }) })).toThrow();
  expect(() => figureAt([0], 0, { ...adapters, describe: () => "  " })).toThrow();
});
