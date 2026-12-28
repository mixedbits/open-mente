/** Summary statistics for the paired opponent benchmarks. */

export const mean = (xs: readonly number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;

/** Two-sided 95% Student t critical values for 1..30 degrees of freedom. */
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];

/** Critical value for a two-sided 95% interval. More than 30 degrees of freedom keep the 30-degree value. */
export function t95(df: number) {
  if (!Number.isInteger(df) || df < 1) throw Error("Degrees of freedom must be a positive whole number.");
  return T95[Math.min(df, T95.length) - 1]!;
}

/** Approximate 95% interval; a null standard error yields null, and a null df uses the normal value. */
export function interval95(estimate: number, se: number | null, df: number | null): readonly [number, number] | null {
  if (se === null) return null;
  const critical = df === null ? 1.96 : t95(df);
  return [estimate - critical * se, estimate + critical * se];
}

/** Standard error of the mean across independent block estimates. */
export function meanSE(values: readonly number[], center = mean(values)): number | null {
  if (values.length < 2) return null;
  return Math.sqrt(mean(values.map((value) => (value - center) ** 2)) / (values.length - 1));
}

/** Paired standard error from the sum and sum of squares of per-pair gains. */
export function pairedSE(total: number, squares: number, n: number): number {
  if (!Number.isSafeInteger(n) || n < 2) throw Error("At least two observations are required.");
  const gain = total / n;
  return Math.sqrt((squares / n - gain * gain) / (n - 1));
}
