/**
 * Entry point of the compiled desktop sidecar. The same binary is the gateway and, started with
 * PYTHON_RUNNER_FLAG by the gateway itself, the math checker's sandboxed Python runner (verify/sandbox.ts).
 */
import { PYTHON_RUNNER_FLAG } from "./verify/sandbox.ts";

if (process.argv.includes(PYTHON_RUNNER_FLAG)) {
  await import("./verify/runner.ts");
} else {
  await import("./main.ts");
}
