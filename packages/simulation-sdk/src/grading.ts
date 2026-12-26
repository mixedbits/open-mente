/** Scores for worker-side grading. Null means no grade can be recorded. */
export type Score = number | null;

/** Absolute tolerance in the answer's units. The endpoints are inclusive. */
export function numeric(given: unknown, expected: number, tolerance = 0): Score {
  if (!Number.isFinite(expected) || !Number.isFinite(tolerance) || tolerance < 0)
    throw new RangeError("Expected a finite target and a nonnegative finite tolerance");
  if (typeof given !== "number" || !Number.isFinite(given)) return null;
  if (tolerance === 0) return given === expected ? 1 : 0;
  // A decimal endpoint such as 0.8 - 0.1 can round just above the intended 0.7.
  const difference = Math.abs(given - expected);
  const rounding = Number.EPSILON * Math.max(Math.abs(given), Math.abs(expected), tolerance);
  return difference <= tolerance || difference - tolerance <= Math.min(rounding, tolerance * 1e-6) ? 1 : 0;
}

function validToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

function validList(value: unknown): value is string[] {
  if (!Array.isArray(value) || !value.length || value.length > 256) return false;
  for (const token of value) if (!validToken(token)) return false;
  return true;
}

/** Compare canonical outcome IDs after the plugin has checked legality. */
export function oneOf(given: unknown, accepted: readonly string[]): Score {
  if (!validList(accepted)) throw new RangeError("Expected 1 to 256 valid outcomes");
  if (!validToken(given)) return null;
  return accepted.includes(given) ? 1 : 0;
}
