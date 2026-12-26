/** Callers own the stream so resuming an experiment also resumes its sampling sequence. */
type Random = () => number;

function finite(value: number) {
  if (!Number.isFinite(value)) throw new RangeError("Expected a finite number");
  return value;
}

function unit(random: Random) {
  const u = finite(random());
  if (u < 0 || u >= 1) throw new RangeError("Random draws must be in [0, 1)");
  return u;
}

/** Partial Fisher–Yates. Each selected position consumes exactly one draw. */
export function sample<T>(random: Random, population: readonly T[], count: number) {
  if (!Number.isSafeInteger(count) || count < 0 || count > population.length) throw new RangeError("Invalid sample size");
  const pool = population.slice();
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor((pool.length - i) * unit(random));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, count);
}
