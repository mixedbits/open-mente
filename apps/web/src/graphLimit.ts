import { all, create, type BigNumber } from "mathjs";
import type { Approach } from "./graphTypes.ts";

/** A limit as it is written: "\\lim_{x \\to 2^+} …" (typeset) or "lim x->2 …", "lim_(x→0+) …", "limit as x approaches 2 of …" (typed). Null when the line isn't one. */
export function limitOf(line: string): { variable: string; to: string; side: "+" | "-" | null; body: string } | null {
  const s = line
    .replace(/(?<!\\)\$/g, "")
    .replace(/\\displaystyle|\\limits/g, " ")
    .trim()
    .replace(/^\\[([]\s*|\s*\\[)\]]$/g, "")
    // "L = lim …", "f(x) = lim …": what the limit is called isn't part of it.
    .replace(/^[A-Za-z]\w*(\s*\([^()]*\))?\s*=\s*(?=\\?lim)/i, "")
    .trim();
  const tex = /^\\lim\s*_\s*\{\s*(\\?[A-Za-z]+)\s*(?:\\to|\\rightarrow|→|->)\s*((?:[^{}]|\{[^{}]*\})*)\}\s*([\s\S]+)$/.exec(s);
  const typed = tex ? null : /^lim(?:it)?\s*(?:as\s+)?_?\s*[({]?\s*([A-Za-z]\w*)\s*(?:->|→|\\to\b|\b(?:approaches|goes\s+to|tends\s+to|to)\b)\s*(\([^()]*\)|[^\s(){},:]+)\s*[)}]?\s*[,:]?\s*(?:of\s+)?([\s\S]+)$/i.exec(s);
  const m = tex ?? typed;
  if (!m) return null;
  let to = m[2]!.trim().replace(/^\((.*)\)$/, "$1");
  // One side: 2^+, 2^{-}, 0+, 0-.
  const sided = /^(.*?)\s*(?:\^\s*\{?\s*([+-])\s*\}?|([+-]))$/.exec(to);
  let side: "+" | "-" | null = null;
  if (sided && sided[1]!.trim() !== "" && /[0-9A-Za-z)}]$/.test(sided[1]!.trim())) {
    side = (sided[2] ?? sided[3]) as "+" | "-";
    to = sided[1]!.trim();
  }
  // A limit written with its answer ("… = 4") is the limit: the answer is what the graph is for.
  const body = m[3]!.split(/(?<![=<>!])=(?!=)/)[0]!.trim();
  if (!body) return null;
  return { variable: m[1]!.replace(/^\\/, ""), to, side, body };
}

/**
 * Each point is this much closer than the one before (1/√e): so a function that swings isn't sampled at the same place
 * in each swing. Not a round number, whose powers repeat, and not the golden ratio, whose powers fall ever nearer to
 * whole numbers (sin(π/x) sampled that way reads as heading for zero).
 */
const CLOSER = 0.6065306597126334;
/** How many points are taken: from a tenth away down to about 10⁻⁸ (out to about 10⁸, for an infinity). */
const POINTS = 33;

/**
 * The arithmetic a limit is read with: a hundred significant figures, not a computer's usual sixteen. Close to a
 * point a formula is often a difference of nearly equal numbers ((1 − cos x²)/x⁴), and with sixteen figures that
 * difference is rounding and nothing else, which reads as a wrong limit. With a hundred, values within 10⁻⁸ of the
 * point are right even for a difference that small to its sixth power. Numbers are told apart to sixty figures (the
 * library's usual allowance, twelve, would call a point this close to a whole number that whole number).
 */
function longArithmetic(figures: number) {
  const math = create(all!, { number: "BigNumber", precision: figures, relTol: 1e-60, absTol: 1e-63 });
  // The hyperbolic functions by the exponential, which is quick at any size (the library's own take seconds far out).
  // Anything that isn't one of its long numbers goes to the library's own.
  const own = { sinh: math.sinh, cosh: math.cosh, tanh: math.tanh, coth: math.coth, sech: math.sech, csch: math.csch } as Record<string, (x: unknown) => unknown>;
  const by = (name: string, of: (up: BigNumber, down: BigNumber) => BigNumber) => (x: unknown) => (math.isBigNumber(x) ? of(x.exp(), x.neg().exp()) : own[name]!(x));
  math.import(
    {
      sinh: by("sinh", (up, down) => up.minus(down).div(2)),
      cosh: by("cosh", (up, down) => up.plus(down).div(2)),
      tanh: by("tanh", (up, down) => up.minus(down).div(up.plus(down))),
      coth: by("coth", (up, down) => up.plus(down).div(up.minus(down))),
      sech: by("sech", (up, down) => math.bignumber(2).div(up.plus(down))),
      csch: by("csch", (up, down) => math.bignumber(2).div(up.minus(down))),
    },
    { override: true },
  );
  return math;
}
const exact = longArithmetic(100);
/** The same with two hundred figures: the closest value is worked out again with it, and must come out the same. */
const exacter = longArithmetic(200);

/** What a list of values shows: a number with how far off it may be, an infinity, "none" (no values), or null (can't be read off them). */
type Reading = { to: number; unsure: number } | number | "none" | null;

/**
 * What a list of values taken ever closer shows (the last is the closest). `steps[k]` is values[k] − values[k − 1],
 * worked out before rounding to sixteen figures where that was possible. `tiny`: beside the values on the way, a
 * number smaller than this share of them is rounding, not a value. `guarded`: the closest values were left out, not
 * because the function has none there but because working them out was not attempted (see `approachesExactly`), so
 * their absence says nothing. Cautious on purpose: a number only when the
 * values close in on it in a way that says where they end, an infinity only when they grow steadily without
 * slowing, and anything else is "can't be read off them".
 */
function reading(values: number[], steps: number[], tiny: number, guarded = false): Reading {
  let end = values.length;
  while (end > 0 && !Number.isFinite(values[end - 1]!)) end--;
  const kept = values.map((_, k) => k).filter((k) => k < end && Number.isFinite(values[k]!));
  const v = kept.map((k) => values[k]!);
  // The step into each kept value: the exact one when the value before it was kept too.
  const d = kept.map((k, at) => (at === 0 ? NaN : kept[at - 1] === k - 1 && Number.isFinite(steps[k]!) ? steps[k]! : values[k]! - values[kept[at - 1]!]!));
  const n = v.length;
  if (n === 0) return "none";
  const a = v[n - 1]!;
  const up = a > 0 ? Infinity : -Infinity;
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  // Closer in, values too large for a number to hold (worked out, with the long arithmetic, and past 10³⁰⁸): they
  // say which way it grows, whatever the smaller values before them did (2^x − x^100 is below zero until x is about
  // a thousand). The closer half of them all one way: growth that way. Both ways there: nothing can be said (e^x sin x).
  const beyond = values.slice(end);
  if (!guarded && beyond.length >= 2 && beyond.every((x) => x === Infinity || x === -Infinity)) {
    const closest = beyond.slice(Math.floor(beyond.length / 2));
    return closest.every((x) => x === closest[0]) ? closest[0]! : null;
  }
  if (end < values.length) {
    // Closer in, the values stop being numbers (too large to hold, or not defined). Shooting up by a thousandfold a
    // step is growth without bound; a value that had stopped moving is that value; anything else can't be told.
    const [x, y, z] = [Math.abs(v[n - 3] ?? NaN), Math.abs(v[n - 2] ?? NaN), Math.abs(a)];
    if (guarded) return n >= 6 && a !== 0 && d.slice(-5).every((x2) => Math.abs(x2) <= 1e-12 * (1 + Math.abs(a))) ? { to: a, unsure: 0 } : null;
    if (x > 0 && z >= 1000 * y && y >= 1000 * x && Math.sign(a) === Math.sign(v[n - 2]!)) return up;
    // (Or by thirty figures in one step, when only two values could be held at all: e^(x²).)
    if (n >= 2 && y > 0 && z >= 1e30 * y && Math.sign(a) === Math.sign(v[n - 2]!)) return up;
    if (n >= 6 && a !== 0 && d.slice(-5).every((x2) => Math.abs(x2) <= 1e-12 * (1 + Math.abs(a)))) return { to: a, unsure: 0 };
    return null;
  }
  if (n < 8) return null;
  // (The values nearby: the last ten. Where the reading began, the function may have been of another size altogether.)
  const big = Math.max(...v.slice(-10).map(Math.abs));
  // (With a hundred figures, what is left after the sixtieth is rounding whatever the values around it.)
  const number = (to: number, unsure: number): Reading => ({ to: Math.abs(to) <= tiny * big || (tiny < 1e-20 && Math.abs(to) <= 1e-60) ? 0 : to, unsure });
  const sizes = v.slice(-6).map(Math.abs);
  // The values themselves a fixed share of the one before, each time (a power of the distance, and nothing added): zero.
  const shares = sizes.slice(1).map((x, k) => x / sizes[k]!);
  if (shares.every((q) => q <= 0.9) && spread(shares) <= 1e-6) return { to: 0, unsure: 0 };
  const last = d.slice(-5);
  // Not changing at all: that is the value. Unless it is exactly nothing, reached in one leap after standing still
  // or creeping: a difference of numbers too large for even a hundred figures collapses like that (cosh²x − sinh²x,
  // far out, is 1, then all at once 0), and what it collapses to is not the limit.
  const still = (x: number) => Math.abs(x) <= 1e-12 * (1 + Math.abs(a));
  if (last.every(still)) {
    let from = n - 1;
    while (from > 0 && still(d[from]!)) from--;
    const before = Math.max(...[1, 2, 3].map((k) => Math.abs(d[from - k] ?? 0)));
    if (a === 0 && d.slice(from + 1).every((x) => x === 0) && from >= 2 && Math.abs(d[from]!) > 100 * before) return null;
    return number(a, Math.max(...last.map(Math.abs)));
  }
  // Closing in with each step a fixed share of the one before (how a power of the distance closes in): where it ends
  // can be worked out. A share that drifts, or is near one, is closing in too slowly to say where.
  const [d3, d2, d1, d0] = last.slice(-4) as [number, number, number, number];
  if ([d0, d1, d2, d3].every((x) => x > 0) || [d0, d1, d2, d3].every((x) => x < 0)) {
    const r1 = d0 / d1;
    const r2 = d1 / d2;
    const r3 = d2 / d3;
    const drifts = Math.max(Math.abs(r1 - r2), Math.abs(r2 - r3));
    if (r1 <= 0.9 && drifts <= 0.05 * (1 - r1) ** 2) {
      const to = a + (d0 * r1) / (1 - r1);
      // How far off: how much the answer moved in one step, and how much the drift in the share could move it.
      const unsure = Math.max(Math.abs(to - (v[n - 2]! + (d1 * r2) / (1 - r2))), (Math.abs(d0) * drifts) / (1 - r1) ** 2);
      if (unsure <= 5e-4 * (1 + Math.abs(to))) return number(Math.abs(to) <= 3 * unsure + 1e-12 * big ? 0 : to, unsure);
    }
  }
  // Swinging about a value, ever less (the last steps go both ways): the value is within the last swings.
  const recent = d.slice(-8);
  if (recent.some((x) => x > 0) && recent.some((x) => x < 0)) {
    const w = Math.min(8, Math.floor(n / 2));
    const unsure = spread(v.slice(-6));
    if (spread(v.slice(-w)) <= 0.5 * spread(v.slice(-2 * w, -w)) && unsure <= 5e-4 * (1 + Math.abs(a))) return number(Math.abs(a) <= 3 * unsure ? 0 : a, unsure);
  }
  // Growing without bound: every one of the last values larger than the one before, with one sign, not slowing down
  // at all (a value closing in on a number rises ever more slowly), and well past where it began.
  const sign = Math.sign(a);
  const rising = v.slice(-6).every((y) => Math.sign(y) === sign) && sizes.every((y, k) => k === 0 || y > sizes[k - 1]!);
  return rising && sizes[5]! - sizes[4]! >= 0.999 * (sizes[2]! - sizes[1]!) && sizes[5]! >= 3 * Math.abs(v[0]!) ? up : null;
}

/** A number read off values, to the places that can be trusted: four decimal places (four figures, below one), fewer when it may be further off than that. */
function trusted(to: number, unsure: number): number {
  const finest = Math.abs(to) >= 1 ? 1e-4 : Math.abs(to) * 1e-4;
  const unit = unsure > 0 ? 10 ** Math.ceil(Math.log10(10 * unsure)) : 0;
  const r = unit > finest ? Number((Math.round(to / unit) * unit).toPrecision(12)) : Math.abs(to) >= 1 ? Math.round(to * 1e4) / 1e4 : Number(to.toPrecision(4));
  return r === 0 ? 0 : r;
}

/** What a list of values taken ever closer settles on (the last is the closest): a number, an infinity, "none" when there are no values, or null when it can't be read off them. */
export function settles(values: number[]): Approach {
  const r = reading(values, values.map((x, k) => (k ? x - values[k - 1]! : NaN)), 1e-9);
  return r !== null && typeof r === "object" ? trusted(r.to, r.unsure) : r;
}

/** The values of a function at a list of points, closest last, and the step into each. */
type Sampled = { values: number[]; steps: number[]; /** The closest values were left out unworked (not for want of a value). */ guarded?: boolean; /** The closest value came out differently with more figures: a hundred were not enough, and nothing can be read. */ lost?: boolean };

/**
 * What a function's values approach at a point, from each side: from values ever closer to it (or ever further out,
 * for an infinity), taken twice at different places; the two must agree, or it can't be told. `sample(dir, shift)`
 * gives the values on one side (dir −1 is below the point; for an infinity, further out each time), the second time
 * at points `shift` times as far; `here` is the function's own value at the point, and `around` the size of its values
 * a tenth away.
 */
function approach(finite: boolean, sample: (dir: 1 | -1, shift: number) => Sampled, here: number, around: number, tiny: number): { left: Approach; right: Approach } {
  const close = (x: { to: number; unsure: number }, y: { to: number; unsure: number }) => Math.abs(x.to - y.to) <= 3 * (x.unsure + y.unsure) + 1e-12 * (1 + Math.abs(x.to));
  const agreed = (dir: 1 | -1): Reading => {
    const [first, second] = [sample(dir, 1), sample(dir, 0.77)];
    if (first.lost || second.lost) return null;
    const one = reading(first.values, first.steps, tiny, first.guarded);
    const two = reading(second.values, second.steps, tiny, second.guarded);
    if (one === "none" || two === "none") return one === two ? "none" : null;
    if (one === null || two === null) return null;
    if (typeof one === "number" || typeof two === "number") return one === two ? one : null;
    return close(one, two) ? { to: one.to, unsure: Math.max(one.unsure, two.unsure, Math.abs(one.to - two.to)) } : null;
  };
  const shown = (r: Reading): Approach => (r !== null && typeof r === "object" ? trusted(r.to, r.unsure) : r);
  if (!finite) {
    const out = shown(agreed(1));
    return { left: out, right: out };
  }
  let left = agreed(-1);
  let right = agreed(1);
  const numbers = (r: Reading): r is { to: number; unsure: number } => r !== null && typeof r === "object";
  // The two sides at the same value, as far as either can be trusted: one value.
  if (numbers(left) && numbers(right) && close(left, right)) left = right = { to: left.unsure <= right.unsure ? left.to : right.to, unsure: Math.max(left.unsure, right.unsure) };
  // The function's own value at the point, when it has one and the values close in on it: the limit is that value.
  // (Its value there, when that is nothing beside the values around it, is zero: rounding in the arithmetic. And only
  // when they are the same to a part in a million: a value set apart from the rest by a little is not the limit.)
  const at = Number.isFinite(here) && Math.abs(here) <= tiny * around ? 0 : here;
  const snap = (r: Reading): Reading => (numbers(r) && Number.isFinite(at) && Math.abs(r.to - at) <= Math.min(3 * r.unsure + 1e-12 * (1 + Math.abs(at)), 1e-6 * (1 + Math.abs(at))) ? { to: at, unsure: 0 } : r);
  return { left: shown(snap(left)), right: shown(snap(right)) };
}

/** What f's values approach at a point, with a computer's usual sixteen figures (so not for formulas that are differences of nearly equal numbers; the graph reads limits with `approachesExactly`). */
export function approaches(f: (v: number) => number, at: number): { left: Approach; right: Approach } {
  const far = 0.1 * Math.max(1, Math.abs(at));
  const points = (dir: 1 | -1, shift: number) => Array.from({ length: 20 }, (_, k) => (Number.isFinite(at) ? at + dir * far * shift * 0.6065306597 ** k : ((at > 0 ? 10 : -10) * shift) / 0.6065306597 ** k));
  const sample = (dir: 1 | -1, shift: number): Sampled => {
    const values = points(dir, shift).map(f);
    return { values, steps: values.map((x, k) => (k ? x - values[k - 1]! : NaN)) };
  };
  const around = Number.isFinite(at) ? Math.max(0, ...[f(at - far), f(at + far)].filter((x) => Number.isFinite(x)).map(Math.abs)) : 0;
  return approach(Number.isFinite(at), sample, Number.isFinite(at) ? f(at) : NaN, around, 1e-9);
}

/** Raised when reading a limit to a hundred figures is taking too long: the ordinary reading is used. */
class TooSlow extends Error {}

/**
 * How long reading a limit to a hundred figures may take, in ms: in all, and for any one value. Past either, the
 * ordinary reading is used. Tests lift them (`liftExactTimeLimits`): on a busy machine they would change the answer.
 */
const EXACT_TIME_LIMITS = { whole: 3000, each: 150 };

/** For tests only: no time limit on reading a limit to a hundred figures, so the answer doesn't depend on the machine's load. */
export function liftExactTimeLimits(): void {
  EXACT_TIME_LIMITS.whole = Infinity;
  EXACT_TIME_LIMITS.each = Infinity;
}

/**
 * What an expression's values approach at a point, worked out to a hundred figures: `text` is the expression as mathjs
 * reads it, in `name`; `given` the values of other letters, each as mathjs reads it, in the order they were written
 * (worked out to a hundred figures too: a = pi is π, not its first sixteen figures); `to` the point, as mathjs reads
 * it, or an infinity. `reach` is how close the closest values were (how far out, for an infinity): what the function
 * does nearer than that isn't seen. Arithmetic on numbers with millions of figures (e^x far out, inside a sine) can
 * take minutes, and can't be stopped once begun. So for an expression with a function that is slow on such numbers
 * (the trigonometric ones, and a few more), a value is worked out only where `usual`, the same
 * function in a computer's usual arithmetic, has one: where that overflows, the numbers inside are the astronomic
 * ones. Values left out that way prove nothing (`guarded`). Powers, roots, exponentials and logarithms are quick
 * at any size and are always worked out. Past a time limit this throws `TooSlow`.
 */
export function approachesExactly(text: string, name: string, given: [string, string][], to: string | number, usual: (x: number) => number): { left: Approach; right: Approach; reach: number } {
  const code = exact.compile(text);
  const scope: Record<string, unknown> = {};
  for (const [letter, value] of given) scope[letter] = exact.evaluate(value, { ...scope });
  // The same with two hundred figures, for the check of the closest value.
  const again = exacter.compile(text);
  const scope2: Record<string, unknown> = {};
  for (const [letter, value] of given) scope2[letter] = exacter.evaluate(value, { ...scope2 });
  /** Does the value at this point come out the same with two hundred figures (to thirty)? */
  const holds = (x: BigNumber, y: BigNumber): boolean => {
    try {
      const z = again.evaluate({ ...scope2, [name]: exacter.bignumber(x.toString()) }) as unknown;
      if (!exacter.isBigNumber(z) || !z.isFinite()) return true;
      const y2 = exacter.bignumber(y.toString());
      return z.minus(y2).abs().lte(z.abs().plus(y2.abs()).times("1e-30").plus("1e-60"));
    } catch {
      return true;
    }
  };
  // The time limit: for any one value (the next, further out, takes longer still: a value that takes a hundred times
  // the usual is the sign of numbers with millions of figures), and, generously, for the whole reading.
  const started = performance.now();
  const slowOnHuge = /\b(sin|cos|tan|sec|csc|cot|asin|acos|atan|acot|asec|acsc|asinh|acosh|atanh|zeta|gamma|lgamma|erf|factorial|mod)\b|[!%]/.test(text);
  let leftOut = false;
  // The function's value at a point: a number to a hundred figures, or nothing where it has none (or isn't real).
  const f = (x: BigNumber): BigNumber | null => {
    const before = performance.now();
    if (before - started > EXACT_TIME_LIMITS.whole) throw new TooSlow();
    if (slowOnHuge && !Number.isFinite(usual(x.toNumber()))) {
      leftOut = true;
      return null;
    }
    let b: unknown;
    try {
      const y = code.evaluate({ ...scope, [name]: x }) as unknown;
      b = typeof y === "number" ? exact.bignumber(y) : typeof y === "boolean" ? exact.bignumber(y ? 1 : 0) : y;
    } catch {
      b = null;
    }
    if (performance.now() - before > EXACT_TIME_LIMITS.each) throw new TooSlow();
    return exact.isBigNumber(b) && b.isFinite() ? b : null;
  };
  const at = typeof to === "number" ? null : (exact.evaluate(to, { ...scope }) as BigNumber);
  const outward = typeof to === "number" && to < 0 ? -1 : 1;
  const size = at ? Math.max(1, Math.abs(at.toNumber())) : 1;
  const closer = exact.bignumber(CLOSER);
  // From a tenth of the point's size away down to about 10⁻⁸ (for a large point, more values, to get as close).
  const count = at ? Math.min(80, Math.ceil(Math.log((0.1 * size) / 1e-8) / Math.log(1 / CLOSER)) + 1) : POINTS;
  const sample = (dir: 1 | -1, shift: number): Sampled => {
    const ys: (BigNumber | null)[] = [];
    const xs: BigNumber[] = [];
    leftOut = false;
    let h = exact.bignumber(at ? 0.1 * size * shift : 10 * shift);
    for (let k = 0; k < count; k++) {
      xs.push(at ? (dir > 0 ? at.plus(h) : at.minus(h)) : h.times(outward));
      ys.push(f(xs[k]!));
      h = at ? h.times(closer) : h.div(closer);
    }
    // The closest value that was worked out, worked out again with twice the figures.
    let closest = ys.length - 1;
    while (closest >= 0 && !ys[closest]) closest--;
    const lost = closest >= 0 && !holds(xs[closest]!, ys[closest]!);
    const values = ys.map((y) => (y ? y.toNumber() : NaN));
    return { values, steps: ys.map((y, k) => (k && y && ys[k - 1] ? y.minus(ys[k - 1]!).toNumber() : NaN)), guarded: leftOut, lost };
  };
  const tenth = at ? [f(at.minus(0.1 * size)), f(at.plus(0.1 * size))].flatMap((y) => (y ? [Math.abs(y.toNumber())] : [])) : [];
  const here = at ? f(at) : null;
  const read = approach(!!at, sample, here ? here.toNumber() : NaN, Math.max(0, ...tenth), 1e-30);
  return { ...read, reach: at ? 0.1 * size * CLOSER ** (count - 1) : 10 / CLOSER ** (count - 1) };
}
