/** Repeatable native check for the fixed turn/river spots. From the plugin:
 * `node scripts/solver-check.ts` (or `pnpm --filter @openmente/plugin-poker check:solver`). */
import { hasSolver } from "../src/solver.ts";
import { SOLVER_FIXTURES, solverFixtureView } from "../src/solver-fixtures.ts";
import { HOST_ASK_LIMIT_MS, RESPONSE_BUDGET_MS } from "../src/solver-limits.ts";
import { solverPlay } from "../src/solver-play.ts";

if (!hasSolver()) {
  console.error("Native Hold’em solver isn't available for this computer.");
  process.exit(1);
}

let failed = 0;
const rows: { name: string; street: number; method: string; move: string; ms: number }[] = [];
for (const fixture of SOLVER_FIXTURES) {
  const view = solverFixtureView(fixture);
  const started = performance.now();
  const result = await solverPlay(view, () => 0.4, false, started + RESPONSE_BUDGET_MS);
  const ms = Math.round(performance.now() - started);
  const ok = result.method === "solver" && ms <= RESPONSE_BUDGET_MS;
  if (!ok) failed++;
  rows.push({ name: fixture.name, street: fixture.street, method: result.method, move: result.move, ms });
  console.log(`${ok ? "ok" : "FAIL"} ${fixture.name}: street ${fixture.street}, ${result.method} ${result.move}, ${ms} ms`);
}
const native = rows.filter((row) => row.method === "solver").length;
console.log(`Native answers: ${native}/${rows.length}; max ${Math.max(...rows.map((row) => row.ms))} ms (budget ${RESPONSE_BUDGET_MS} ms, host ${HOST_ASK_LIMIT_MS} ms).`);
if (failed) {
  console.error(`${failed} fixture${failed === 1 ? "" : "s"} missed the ${RESPONSE_BUDGET_MS} ms budget or fell back.`);
  process.exit(1);
}
