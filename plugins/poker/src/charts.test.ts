import { expect, test } from "vitest";
import { chart, type Chart } from "./charts.ts";
import { build, type Draft } from "./build.ts";
import data from "./charts.json" with { type: "json" };

const draft = (n: number, log: string[] = [], cards = "AsAd"): Draft => ({
  title: "",
  game: "holdem",
  blinds: [1, 2],
  ante: 0,
  log,
  seats: Array.from({ length: n }, (_, i) => ({
    name: "P" + i,
    stack: 200,
    ...(i === (log.length + 3) % n ? { cards } : {}),
  })),
});

test.each([3, 4, 5, 6, 7, 8, 9])("preflop chart with %i players", (n) => {
  const first = draft(n);
  expect(chart(first)).toContain("raise to 2.5 BB");
  const facing = draft(n, ["r5", ...Array(n - 2).fill("f")]);
  expect(chart(facing)).toContain("BB, AA");
  expect(chart(facing)).toContain("raise to 7.5 BB");
  const result = build(first);
  expect(result).toMatchObject({ analysis: chart(first) });
  expect(chart(draft(n, [], "AdKd"))).toContain("AKs");
  expect(chart(draft(n, [], "KdAs"))).toContain("AKo");
  const table = (data as unknown as Chart[])[n - 3]!;
  expect(table.hands).toHaveLength(169);
  expect(table.gap).toBeLessThan(0.02);
  expect(Object.keys(table.entries)).toHaveLength(n - 1 + (n * (n - 1)) / 2);
  for (const entry of Object.values(table.entries)) {
    expect(entry.rows).toHaveLength(169);
    expect(
      entry.rows.every(
        (row) =>
          row.length === entry.moves.length * 2 && Math.abs(row.reduce((s, v, i) => s + (i % 2 ? 0 : v), 0) - 1000) <= 2,
      ),
    ).toBe(true);
  }
});

test("only supported paths with known actor cards are priced", () => {
  const d = draft(5);
  for (const log of [["c"], ["r4"], ["r5", "c"], ["r5", "r15"], ["f", "f", "f", "f"]])
    expect(chart(draft(5, log))).toBeUndefined();
  expect(chart({ ...d, ante: 1 })).toBeUndefined();
  expect(chart({ ...d, game: "omaha" })).toBeUndefined();
  expect(chart({ ...d, seats: d.seats.map(({ name, stack }) => ({ name, stack, shown: "AsAd" })) })).toBeUndefined();
  expect(chart({ ...d, seats: d.seats.map((s) => ({ ...s, stack: 100 })) })).toBeUndefined();
});

test("the replay chart stops at the action and uses only the acting player's cards", () => {
  const d = draft(4, ["f"]);
  const view = (cards: string) => {
    const result = build({
      ...d,
      seats: d.seats.map((s, i) => (i === 1 ? { ...s, cards } : s)),
      log: ["f", "r5", "f", "c", "=2c4d6h"],
    });
    if (!("draft" in result)) throw Error(result.error);
    return result.before[1];
  };
  expect(view("QsQh")).toEqual(chart(d));
  expect(view("5s5h")).toEqual(chart(d));
});

test("compacted nine-seat replays count omitted folds when finding the next position", () => {
  const d = draft(9, ["f"]);
  const result = build({ ...d, log: ["f", "r5", "f", "f", "f", "f", "f", "f", "c", "=2c4d6h"] });
  if (!("draft" in result)) throw Error(result.error);
  expect(result.out).toBeGreaterThan(0);
  expect(result.before[0]).toContain("P4 (UTG+1, AA)");
  expect(chart(draft(8))).toContain("P3 (UTG, AA)");
});
