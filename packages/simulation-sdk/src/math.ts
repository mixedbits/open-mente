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

export function uniform(random: Random, min = 0, max = 1) {
  if (finite(min) >= finite(max)) throw new RangeError("Expected increasing bounds");
  const span = finite(max - min);
  return min + unit(random) * span;
}

export function bernoulli(random: Random, probability: number) {
  if (finite(probability) < 0 || probability > 1) throw new RangeError("Expected a probability in [0, 1]");
  return unit(random) < probability ? 1 : 0;
}

/** Box–Muller, with no cached second sample to persist across snapshots. */
export function normal(random: Random, mean = 0, deviation = 1) {
  if (finite(deviation) <= 0) throw new RangeError("Expected a positive standard deviation");
  finite(mean);
  const radius = Math.sqrt(-2 * Math.log1p(-unit(random)));
  return finite(mean + deviation * radius * Math.cos(2 * Math.PI * unit(random)));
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

function checkCount(count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 1_000_000) throw new RangeError("Expected 1 to 1,000,000 iterations");
}

/** Welford's running mean and sum of squared deviations. */
export function summarize(values: Iterable<number>) {
  let count = 0,
    mean = 0,
    m2 = 0,
    min = Infinity,
    max = -Infinity;
  // Center on the first observation to preserve small differences at large offsets.
  let origin = 0;
  for (const x of values) {
    checkCount(++count);
    if (count === 1) origin = x;
    const centered = finite(x) - origin;
    const delta = centered - mean;
    mean = finite(mean + delta / count);
    m2 = finite(m2 + delta * (centered - mean));
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  if (!count) throw new RangeError("Expected at least one observation");
  const variance = count > 1 ? m2 / (count - 1) : null;
  return {
    count,
    min,
    max,
    mean: finite(mean + origin),
    sampleVariance: variance,
    standardError: variance === null ? null : Math.sqrt(variance / count),
  };
}

export function monteCarlo(random: Random, trials: number, trial: (random: Random) => number) {
  checkCount(trials);
  function* observations() {
    for (let i = 0; i < trials; i++) yield trial(random);
  }
  return summarize(observations());
}

export interface Motion {
  position: number;
  velocity: number;
}

/** Velocity Verlet for one-dimensional systems with position-only acceleration. */
export function integrate(
  initial: Motion,
  acceleration: (position: number) => number,
  duration: number,
  steps: number,
): Motion {
  checkCount(steps);
  if (finite(duration) <= 0) throw new RangeError("Expected positive elapsed time");
  const dt = duration / steps;
  let position = finite(initial.position),
    velocity = finite(initial.velocity);
  let a = finite(acceleration(position));
  for (let i = 0; i < steps; i++) {
    const half = finite(velocity + 0.5 * dt * a);
    position = finite(position + dt * half);
    a = finite(acceleration(position));
    velocity = finite(half + 0.5 * dt * a);
  }
  return { position, velocity };
}
