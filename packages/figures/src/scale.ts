/** Axes: round tick values for a range of data, and numbers written the way a reader expects them. */

export interface Ticks {
  values: number[];
  low: number;
  high: number;
  step: number;
}

/** About `count` ticks at round values (1, 2 or 5 times a power of ten) covering `low`…`high`. */
export function niceTicks(low: number, high: number, count = 5): Ticks {
  let a = low;
  let b = high;
  if (!(b > a)) {
    // One value, or none: a range is made round it so there is still an axis.
    const pad = a === 0 ? 1 : Math.abs(a) * 0.5;
    a -= pad;
    b += pad;
  }
  const rough = (b - a) / Math.max(1, count);
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  // The finest round step that does not crowd the axis: a coarser one wastes the plot on empty range.
  let step = 10 * power;
  for (const factor of [1, 2, 5]) {
    const candidate = factor * power;
    const intervals = Math.ceil(b / candidate - 1e-9) - Math.floor(a / candidate + 1e-9);
    if (intervals <= count + 2) {
      step = candidate;
      break;
    }
  }
  const first = Math.floor(a / step + 1e-9) * step;
  const last = Math.ceil(b / step - 1e-9) * step;
  const values: number[] = [];
  // The count is bounded by `count` and the rounding; the cap is for a step that underflows.
  for (let k = 0; k <= 60; k++) {
    const value = first + k * step;
    if (value > last + step * 1e-6) break;
    values.push(Math.abs(value) < step * 1e-9 ? 0 : value);
  }
  return { values, low: first, high: last, step };
}

const CURRENCY = ["$", "€", "£", "¥"];

function withUnit(text: string, unit: string): string {
  if (unit === "") return text;
  if (CURRENCY.includes(unit)) {
    if (text.startsWith("−")) return "−" + unit + text.slice(1);
    return unit + text;
  }
  if (unit === "%" || unit === "°") return text + unit;
  return text + " " + unit;
}

function grouped(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function fixed(value: number, decimals: number): string {
  const [whole, fraction] = Math.abs(value).toFixed(decimals).split(".");
  const sign = value < 0 && Number(Math.abs(value).toFixed(decimals)) !== 0 ? "−" : "";
  if (fraction === undefined) return sign + grouped(whole ?? "0");
  return `${sign}${grouped(whole ?? "0")}.${fraction}`;
}

/** How many decimals a tick step needs to be told from its neighbours. */
export function decimalsFor(step: number): number {
  if (!(step > 0) || step >= 1) return 0;
  return Math.min(6, Math.ceil(-Math.log10(step) - 1e-9));
}

/**
 * A number for an axis or a label: in full with thousands separators below ten thousand, compact (12.5K, 3M) on a
 * scale that reaches it. `scaleMax` is the largest value on the same axis, so every tick is written one way.
 */
export function formatNumber(value: number, step: number, scaleMax: number, unit = ""): string {
  const top = Math.abs(scaleMax);
  if (top >= 10_000) {
    let divisor = 1_000;
    let suffix = "K";
    if (top >= 1e9) {
      divisor = 1e9;
      suffix = "B";
    } else if (top >= 1e6) {
      divisor = 1e6;
      suffix = "M";
    }
    const scaled = value / divisor;
    const text = value === 0 ? "0" : fixed(scaled, decimalsFor(step / divisor)) + suffix;
    return withUnit(text, unit);
  }
  return withUnit(fixed(value, decimalsFor(step)), unit);
}

/** A value along an x axis of numbers: years are written without a separator. */
export function formatPlain(value: number, step: number): string {
  const yearLike = Number.isInteger(value) && Number.isInteger(step) && Math.abs(value) >= 1000 && Math.abs(value) < 3000;
  if (yearLike) return String(value);
  return formatNumber(value, step, Math.abs(value));
}
