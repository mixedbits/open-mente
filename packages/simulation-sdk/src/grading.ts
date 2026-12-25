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

/** Compare complete paths. Optional prefix credit stops at the first wrong action. */
export function sequence(given: unknown, paths: readonly (readonly string[])[], partial = false): Score {
  if (!Array.isArray(paths) || !paths.length || paths.length > 64) throw new RangeError("Expected 1 to 64 paths");
  for (const path of paths) if (!validList(path)) throw new RangeError("Expected 1 to 256 actions per path");
  if (!validList(given)) return null;
  let best = 0;
  for (const path of paths) {
    let matched = 0;
    while (matched < path.length && matched < given.length && path[matched] === given[matched]) matched++;
    if (matched === path.length && matched === given.length) return 1;
    if (partial) best = Math.max(best, matched / Math.max(path.length, given.length));
  }
  return best;
}

/** Combine already-graded criteria. Never drop an unreadable part from the denominator. */
export function weighted(parts: readonly { score: Score; weight: number }[]): Score {
  if (!parts.length || parts.length > 256) throw new RangeError("Expected 1 to 256 criteria");
  let largest = 0;
  let missing = false;
  for (const { score, weight } of parts) {
    if (!Number.isFinite(weight) || weight <= 0) throw new RangeError("Expected positive finite weights");
    largest = Math.max(largest, weight);
    if (score === null) missing = true;
    else if (!Number.isFinite(score) || score < 0 || score > 1) throw new RangeError("Expected scores from 0 to 1");
  }
  if (missing) return null;

  // Scale by a power of two so integer points stay exact at the host's pass boundary.
  // Math.log2(MAX_VALUE) rounds to 1024, which would make the scale infinite.
  const scale = 2 ** Math.min(1023, Math.floor(Math.log2(largest)));
  let total = 0,
    earned = 0;
  for (const { score, weight } of parts) {
    const relative = weight / scale;
    total += relative;
    earned += score! * relative;
  }
  // Decimal weights such as 0.1 + 0.7 of 1 can round just below the 0.8 they stand for.
  return Number((earned / total).toPrecision(15));
}
