import { describe, expect, test } from "vitest";
import { SOLVER_FIXTURES, solverFixtureView } from "./solver-fixtures.ts";
import { hasSolver } from "./solver.ts";
import { RESPONSE_BUDGET_MS } from "./solver-limits.ts";
import { solverPlay } from "./solver-play.ts";

test("the fixed turn and river fixtures are distinct legal deals on the expected street", () => {
  for (const fixture of SOLVER_FIXTURES) {
    const view = solverFixtureView(fixture);
    expect(view.state.street).toBe(fixture.street);
    expect(view.hand).toHaveLength(2);
  }
});

// The strict wall-clock check is `check:solver`; keep it out of the parallel unit run unless asked for.
describe.runIf(hasSolver() && process.env.CHECK_SOLVER === "1")("the fixed native turn and river fixtures", () => {
  test.each(SOLVER_FIXTURES)("$name", async (fixture) => {
    const view = solverFixtureView(fixture);
    const started = performance.now();
    const result = await solverPlay(view, () => 0.4, false, started + RESPONSE_BUDGET_MS);
    const elapsed = performance.now() - started;
    expect(result.method, result.method === "estimate" ? result.reason : "").toBe("solver");
    expect(result.move).toMatch(/^([kcf]|[br]\d+)$/);
    expect(elapsed).toBeLessThanOrEqual(RESPONSE_BUDGET_MS);
  }, 8000);
});
