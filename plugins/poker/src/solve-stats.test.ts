import { expect, test } from "vitest";
import { addSolveEvents, emptySolveStats, readSolveStats, solveStats, solveSummary } from "./solve-stats.ts";

test("solve events aggregate by street, method and fallback reason", () => {
  const stats = addSolveEvents(emptySolveStats(), [
    { street: 2, method: "solver" },
    { street: 2, method: "estimate", reason: "timeout" },
    { street: 3, method: "estimate", reason: "low_quality" },
    { street: 3, method: "estimate", reason: "timeout" },
    { street: 0, method: "chart" },
    { street: 9, method: "estimate", reason: "timeout" },
  ]);
  expect(stats.streets[0]).toMatchObject({ chart: 1, solver: 0, estimate: 0 });
  expect(stats.streets[2]).toMatchObject({ chart: 0, solver: 1, estimate: 1, reasons: { timeout: 1 } });
  expect(stats.streets[3]).toMatchObject({ estimate: 2, reasons: { timeout: 1, low_quality: 1 } });
  expect(readSolveStats(JSON.parse(JSON.stringify(stats)))).toEqual(stats);
  expect(solveSummary(stats)).toEqual({
    text: "GTO solve history: 1 local, 1 chart, 3 fallback (timeout 2, low quality 1).",
    detail: "Preflop: 1 chart; Turn: 1 local, 1 fallback (timeout 1); River: 2 fallback (timeout 1, low quality 1)",
  });
  expect(solveSummary(emptySolveStats())).toBeNull();
  expect(readSolveStats({ version: 2, streets: [] })).toBeNull();
  expect(readSolveStats({ version: 1, streets: [] })).toBeNull();
  expect(addSolveEvents(stats, []).streets[2]!.reasons).toEqual({ timeout: 1 });
});

test("the app record queues concurrent updates and ignores a corrupt record", async () => {
  const saved = new Map<string, unknown>();
  const app = {
    record: (id: string, data: unknown) => void saved.set(id, data),
    records: async () => [...saved].map(([id, data]) => ({ id, at: "2026-12-27T00:00:00.000Z", data })),
  };
  const stats = solveStats(app);
  saved.set("solve-stats", { broken: true });
  expect(await stats.load()).toEqual(emptySolveStats());
  await Promise.all([
    stats.add([{ street: 2, method: "solver" }]),
    stats.add([{ street: 2, method: "estimate", reason: "timeout" }]),
  ]);
  const savedStats = readSolveStats(saved.get("solve-stats"))!;
  expect(savedStats.streets[2]).toMatchObject({ solver: 1, estimate: 1, reasons: { timeout: 1 } });
  expect((await stats.load()).streets[2]!.estimate).toBe(1);
});
