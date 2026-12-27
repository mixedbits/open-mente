import { expect, test } from "vitest";
import {
  EXTENDED_SOLVE_LIMIT_MS,
  HOST_ASK_LIMIT_MS,
  HOST_TOOL_LIMIT_MS,
  MIN_SOLVE_LEFT_MS,
  RESPONSE_BUDGET_MS,
  STREET_SOLVE_LIMIT_MS,
  TOOL_SOLVE_LIMIT_MS,
  TUTOR_SOLVE_LIMIT_MS,
} from "./solver-limits.ts";

test("solver limits fit inside the host call and give each street time within the shared response", () => {
  expect(HOST_ASK_LIMIT_MS).toBe(6000);
  expect(RESPONSE_BUDGET_MS).toBeLessThan(HOST_ASK_LIMIT_MS);
  expect(STREET_SOLVE_LIMIT_MS.every((limit) => limit > MIN_SOLVE_LEFT_MS && limit <= RESPONSE_BUDGET_MS)).toBe(true);
  expect(TOOL_SOLVE_LIMIT_MS).toBeLessThan(HOST_TOOL_LIMIT_MS);
  expect(TUTOR_SOLVE_LIMIT_MS).toBeLessThan(HOST_ASK_LIMIT_MS);
  expect(EXTENDED_SOLVE_LIMIT_MS).toBeGreaterThan(TUTOR_SOLVE_LIMIT_MS);
});
