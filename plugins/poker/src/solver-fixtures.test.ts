import { describe, expect, test } from "vitest";
import { SOLVER_FIXTURES, solverFixtureView } from "./solver-fixtures.ts";
import { hasSolver } from "./solver.ts";
import { HOST_ASK_LIMIT_MS, RESPONSE_BUDGET_MS } from "./solver-limits.ts";
import { solverPlay } from "./solver-play.ts";

describe.runIf(hasSolver())("the fixed native turn and river fixtures", () => {
  test.each(SOLVER_FIXTURES)("$name", async (fixture) => {
    const view = solverFixtureView(fixture);
    const started = performance.now();
    const result = await solverPlay(view, () => 0.4, false, started + RESPONSE_BUDGET_MS);
    const elapsed = performance.now() - started;
    expect(result.method, result.method === "estimate" ? result.reason : "").toBe("solver");
    expect(result.move).toMatch(/^([kcf]|[br]\d+)$/);
    expect(elapsed).toBeLessThanOrEqual(HOST_ASK_LIMIT_MS);
  }, 8000);
});
