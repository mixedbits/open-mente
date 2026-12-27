import { expect, test } from "vitest";
import { addSolveEvents, emptySolveStats, readSolveStats, solveStats, solveSummary } from "./solve-stats.ts";

test("solve events aggregate by street, method and fallback reason", () => {
  const stats = addSolveEvents(emptySolveStats(), [
    { street: 2, method: "solver" },
    { street: 2, method: "estimate", reason: "timeout" },
    { street: 3, method: "estimate", reason: "low_quality" },
    { street: 3, method: "estimate", reason: "timeout" },
    { street: 1, method: "estimate", reason: "calm" },
    { street: 0, method: "chart" },
    { street: 9, method: "estimate", reason: "timeout" },
  ]);
  expect(stats.streets[0]).toMatchObject({ chart: 1, solver: 0, estimate: 0 });
  expect(stats.streets[1]).toMatchObject({ estimate: 1, reasons: { calm: 1 } });
  expect(stats.streets[2]).toMatchObject({ chart: 0, solver: 1, estimate: 1, reasons: { timeout: 1 } });
  expect(stats.streets[3]).toMatchObject({ estimate: 2, reasons: { timeout: 1, low_quality: 1 } });
  expect(readSolveStats(JSON.parse(JSON.stringify(stats)))).toEqual(stats);
  expect(solveSummary(stats)).toEqual({
    text: "GTO solve history: 1 local, 1 chart, 4 fallback (timeout 2, low quality 1, long hand 1).",
    detail:
      "Preflop: 1 chart; Flop: 1 fallback (long hand 1); Turn: 1 local, 1 fallback (timeout 1); River: 2 fallback (timeout 1, low quality 1)",
  });
  expect(solveSummary(emptySolveStats())).toBeNull();
  expect(readSolveStats({ version: 2, streets: [] })).toBeNull();
  expect(readSolveStats({ version: 1, streets: [] })).toBeNull();
  expect(addSolveEvents(stats, []).streets[2]!.reasons).toEqual({ timeout: 1 });
});

test("app records queue concurrent updates and merge separate frames without overwriting", async () => {
  const saved = new Map<string, unknown>();
  const app = {
    record: (id: string, data: unknown) => void saved.set(id, data),
    records: async () => [...saved].map(([id, data]) => ({ id, at: "2026-12-27T00:00:00.000Z", data })),
  };
  const ownId = "solve-stats-own";
  const stats = solveStats(app, ownId);
  saved.set(ownId, { broken: true });
  saved.set("solve-stats-other", { broken: true });
  expect(await stats.load()).toEqual(emptySolveStats());
  await Promise.all([
    stats.add([{ street: 2, method: "solver" }]),
    stats.add([{ street: 2, method: "estimate", reason: "timeout" }]),
  ]);
  const savedStats = readSolveStats(saved.get(ownId))!;
  expect(savedStats.streets[2]).toMatchObject({ solver: 1, estimate: 1, reasons: { timeout: 1 } });
  // A second table/frame writes its own record; both loads see the sum.
  const other = solveStats(app, "solve-stats-other-frame");
  await other.add([{ street: 3, method: "estimate", reason: "low_quality" }]);
  const total = await stats.load();
  expect(total.streets[2]!.solver).toBe(1);
  expect(total.streets[3]!.reasons.low_quality).toBe(1);
  expect((await other.load()).streets[2]!.estimate).toBe(1);
});
