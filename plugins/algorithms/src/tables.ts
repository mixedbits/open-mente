import { only, Recorder, row, times, type Mark, type Run } from "./record.ts";

type Numbers = { a: number[] };
type Target = Numbers & { target: number };
const shown = (n: number) => (n === Infinity ? "∞" : n);
/**
 * The right number among three others, smallest first. How many are less changes from one question to the next, so that
 * its place tells nothing. `near`: what a mistake would give, before the numbers next to it.
 */
export function choices(r: Recorder, right: number, near: number[], least = 0): string[] {
  const others = [...new Set([...near, right - 1, right + 1, right - 2, right + 2, right + 3])].filter((n) => n >= least && n < Infinity);
  const less = others.filter((n) => n < right).slice(0, Math.imul(r.steps.length, 2654435761) >>> 30);
  const more = others.filter((n) => n > right).slice(0, 3 - less.length);
  return [...less, right, ...more].sort((x, y) => x - y).map(String);
}
/** A list that is filled in from the left: what is worked on, the place it looks back to, and those still to come. */
const filling = (name: string, cells: number[], at?: number, from?: number) => row(name, cells.map(shown), { lit: (i) => i === at, done: (i) => i === from, dim: (i) => at !== undefined && i > at });

const CANNOT = "It can't be made";
export function coins({ a: values, target: amount }: Target): Run {
  const r = new Recorder("coins", "Coins tried");
  const best = [0, ...Array<number>(amount).fill(Infinity)];
  const show = (line: string, say: string, total?: number, coin?: number, from?: number) => r.step(line, say, [row("values", values, { lit: (i) => i === coin }), filling("best", best, total, from)]);
  show("start", `Make ${amount} with as few coins as you can. best[n] will be the fewest that make n: 0 for 0, and ∞ until a way is found.`);
  for (let total = 1; total <= amount; total++) {
    const least = Math.min(...values.map((coin) => (coin <= total ? best[total - coin]! + 1 : Infinity)));
    r.decide({ ask: `What are the fewest coins that make ${total}?`, options: [...choices(r, least === Infinity ? Math.ceil(total / Math.min(...values)) : least, [best[total - 1]! + 1]), CANNOT], right: least === Infinity ? CANNOT : String(least), rule: `Take each coin that fits off ${total}, and look up in best what is left. The least of those, and one coin more. If none of what is left can be made, neither can this.` });
    for (const [i, coin] of values.entries()) {
      r.count("Coins tried");
      const left = total - coin;
      if (left < 0) {
        show("compare", `Is ${coin} too much for ${total}? Yes: it can't be used.`, total, i);
        continue;
      }
      const now = best[left]! + 1;
      const isBetter = now < best[total]!;
      show("compare", `Is ${coin} a better last coin for ${total}? It leaves ${left}, ${best[left] === Infinity ? "which can't be made. No." : `so ${shown(best[left]!)} + 1 = ${now}, against ${shown(best[total]!)}. ${isBetter ? "Yes." : "No."}`}`, total, i, left);
      if (!isBetter) continue;
      best[total] = now;
      show("better", `best[${total}] is now ${now}.`, total, i, left);
    }
  }
  const end = best[amount]!;
  r.step("done", end === Infinity ? `These coins can't make ${amount}.` : `${amount} takes ${times(end, "coin")}.`, [row("values", values), row("best", best.map(shown), { done: only(amount) })]);
  return { steps: r.steps, decisions: r.decisions, result: end === Infinity ? "inf" : String(end), todo: [`amount ${amount}`] };
}

export function rods({ a: prices }: Numbers): Run {
  const r = new Recorder("rods", "Cuts tried");
  const length = prices.length;
  const best = Array<number>(length + 1).fill(0);
  const show = (line: string, say: string, n?: number, cut?: number) => r.step(line, say, [row("prices", prices, { lit: (i) => cut !== undefined && i === cut - 1 }), filling("best", best, n, cut === undefined ? undefined : n! - cut)]);
  show("start", `Cut a rod of length ${length} so that its pieces sell for the most. A piece of length 1 sells for ${prices[0]}, the first price. best[n] will be the most for length n.`);
  for (let n = 1; n <= length; n++) {
    const most = Math.max(...prices.slice(0, n).map((price, i) => price + best[n - 1 - i]!));
    r.decide({ ask: `What is the most that a rod of length ${n} can sell for?`, options: choices(r, most, [prices[n - 1]!, best[n - 1]!, most + prices[0]!]), right: String(most), rule: "For each length of the first piece: its price, and the best for what is left. The largest of those." });
    for (let cut = 1; cut <= n; cut++) {
      r.count("Cuts tried");
      const [price, rest] = [prices[cut - 1]!, best[n - cut]!];
      const isBetter = rest + price > best[n]!;
      show("compare", `Is a first piece of ${cut} better for length ${n}? It sells for ${price}, prices[${cut - 1}], and the ${n - cut} left for ${rest}: ${rest + price}, against ${best[n]}. ${isBetter ? "Yes." : "No."}`, n, cut);
      if (!isBetter) continue;
      best[n] = rest + price;
      show("better", `best[${n}] is now ${best[n]}.`, n, cut);
    }
  }
  r.step("done", `A rod of length ${length} sells for ${best[length]} at most.`, [row("prices", prices), row("best", best, { done: only(length) })]);
  return { steps: r.steps, decisions: r.decisions, result: String(best[length]) };
}

export function longestIncreasing({ a }: Numbers): Run {
  const r = new Recorder("lis", "Pairs compared");
  const best = a.map(() => 1);
  const show = (line: string, say: string, i?: number, j?: number) => r.step(line, say, [row("a", a, { lit: (k) => k === i, done: (k) => k === j }, i === undefined ? undefined : { i, j: j! }), filling("best", best, i, j)]);
  show("start", "Find the longest run of numbers that go up, where some may be left out between them. best[i] will be how long the longest is that ends with a[i]: at least 1.");
  for (let i = 1; i < a.length; i++) {
    const length = 1 + Math.max(0, ...a.slice(0, i).flatMap((x, j) => (x < a[i]! ? [best[j]!] : [])));
    r.decide({ ask: `How long is the longest one that ends with a[${i}], the ${a[i]}?`, options: choices(r, length, [], 1), right: String(length), rule: `Look at each number before it that is less than ${a[i]}: one more than the longest that ends there. With none, it is 1.` });
    for (let j = 0; j < i; j++) {
      r.count("Pairs compared");
      const isBetter = a[j]! < a[i]! && best[j]! + 1 > best[i]!;
      show("compare", `Is ${a[j]} less than ${a[i]}? ${a[j]! < a[i]! ? `Yes, and ${best[j]} + 1 = ${best[j]! + 1} is ${isBetter ? "more than" : "no more than"} ${best[i]}.` : "No."}`, i, j);
      if (!isBetter) continue;
      best[i] = best[j]! + 1;
      show("better", `Put ${a[i]} after the ones that end with ${a[j]}: best[${i}] is now ${best[i]}.`, i, j);
    }
  }
  const most = Math.max(...best);
  r.step("done", `The largest in best is ${most}: that is how long it is. It ends with ${a[best.indexOf(most)]}${best.indexOf(most) === best.lastIndexOf(most) ? "" : ", or with another that is as good"}.`, [row("a", a), row("best", best, { done: (i) => best[i] === most })]);
  return { steps: r.steps, decisions: r.decisions, result: String(most) };
}

/** Questions are asked of the last two rows: those above show how it goes. */
const isAsked = (i: number, count: number) => i >= count - 1;
const [DIAGONAL, UP, LEFT] = ["Up and left, and take the letter", "Up", "Left"] as const;
export function longestCommon({ s, t }: { s: string; t: string }): Run {
  const r = new Recorder("lcs", "Cells filled in");
  const table = Array.from({ length: s.length + 1 }, () => Array<number>(t.length + 1).fill(0));
  let out = "";
  const path = new Set<string>();
  const show = (line: string, say: string, isFilled: (i: number, j: number) => boolean, lit?: string, from: string[] = []) => r.step(line, say, [row("out", [...s].slice(0, t.length).map((_, i) => out[i] ?? null))], { grid: {
    name: "table", down: ["", ...s], across: ["", ...t], cells: table.map((each) => [...each]),
    marks: table.map((each, i) => each.map((_, j): Mark | undefined => (lit === `${i} ${j}` ? "lit" : from.includes(`${i} ${j}`) || path.has(`${i} ${j}`) ? "done" : isFilled(i, j) ? undefined : "dim"))),
  } });
  const isEdge = (i: number, j: number) => !i || !j;
  show("start", `Find the longest string whose letters stand in both ${s} and ${t} in the same order. Each cell will say how long it is for the letters down to its row and across to its column. With no letters it is 0.`, isEdge);
  for (let i = 1; i <= s.length; i++) for (let j = 1; j <= t.length; j++) {
    const [up, left, before] = [table[i - 1]![j]!, table[i]![j - 1]!, table[i - 1]![j - 1]!];
    const isSame = s[i - 1] === t[j - 1];
    const value = isSame ? before + 1 : Math.max(up, left);
    if (isAsked(i, s.length)) r.decide({ ask: `Row ${i} is ${s[i - 1]}, column ${j} is ${t[j - 1]}. What goes in that cell?`, options: choices(r, value, [up, left, before, before + 1]), right: String(value), rule: "If the letters are the same, one more than the cell up and to the left. If not, the larger of the one above and the one to the left." });
    table[i]![j] = value;
    r.count("Cells filled in");
    const isFilled = (y: number, x: number) => isEdge(y, x) || y < i || (y === i && x <= j);
    if (isSame) show("same", `${s[i - 1]} and ${t[j - 1]} are the same: one more than up and to the left, ${before} + 1 = ${value}.`, isFilled, `${i} ${j}`, [`${i - 1} ${j - 1}`]);
    else show("most", `${s[i - 1]} and ${t[j - 1]} differ: the larger of ${up} above and ${left} to the left, ${value}.`, isFilled, `${i} ${j}`, [`${i - 1} ${j}`, `${i} ${j - 1}`]);
  }
  let [i, j] = [s.length, t.length];
  const all = () => true;
  while (i && j) {
    const isSame = s[i - 1] === t[j - 1];
    const [up, left] = [table[i - 1]![j]!, table[i]![j - 1]!];
    const here = table[i]![j]!;
    const alsoFine = isSame ? [...(up === here ? [UP] : []), ...(left === here ? [LEFT] : [])] : up === left ? [LEFT] : [];
    // With 0 there is no letter left to find.
    if (here) r.decide({ ask: `Now walk back from row ${i} (${s[i - 1]}), column ${j} (${t[j - 1]}), to find the letters. Which way?`, options: [DIAGONAL, UP, LEFT], right: isSame ? DIAGONAL : up >= left ? UP : LEFT, ...(alsoFine.length ? { fine: alsoFine, note: isSame ? "That way is as long too. The code takes the letter as soon as the two are the same." : "Both ways are as long. The code goes up when they are equal." } : {}), rule: "Where the letters are the same, that letter is taken, and it goes up and left. If not, it goes to the larger of the cell above and the one to the left." });
    path.add(`${i} ${j}`);
    if (isSame) {
      out = s[i - 1]! + out;
      [i, j] = [i - 1, j - 1];
      show("take", `The letters are the same: ${out[0]} is in it. Up and to the left.`, all, `${i} ${j}`);
    } else if (up >= left) {
      i--;
      show("up", `They differ, and ${up} above is ${up === left ? "as large as" : "more than"} ${left} to the left: up.`, all, `${i} ${j}`);
    } else {
      j--;
      show("left", `They differ, and ${left} to the left is more than ${up} above: left.`, all, `${i} ${j}`);
    }
  }
  show("done", out ? `The walk is over: ${out}, ${times(out.length, "letter")} long.` : "The walk is over: they have no letter in common.", all);
  return { steps: r.steps, decisions: r.decisions, result: out };
}

export function subsetSum({ a: values, target }: Target): Run {
  const r = new Recorder("subset-sum", "Cells worked out");
  const can: boolean[][] = [Array.from({ length: target + 1 }, (_, total) => total === 0)];
  /** `at`: the total worked out now. Those after it, up from `value`, are still as they were copied. */
  const show = (line: string, say: string, at?: number, from: number[] = [], isOver = false, value = Infinity) => {
    const last = can.length - 1;
    r.step(line, say, [], { grid: {
      name: "can", down: ["", ...values], across: Array.from({ length: target + 1 }, (_, total) => total),
      cells: ["", ...values].map((_, i) => can[i]?.map((each) => (each ? "T" : "F")) ?? Array<null>(target + 1).fill(null)),
      marks: ["", ...values].map((_, i) => Array.from({ length: target + 1 }, (_, total) => (i === last && total === at ? (isOver ? "done" : "lit") : i === last - 1 && from.includes(total) ? "done" : i === last && total >= value && total > (at ?? -1) ? "dim" : undefined))),
    } });
  };
  show("start", `Can some of these numbers, each used once at most, add up to ${target}? A row says which totals can be made with the numbers down to it. With none, only 0.`);
  for (const [i, value] of values.entries()) {
    const above = can.at(-1)!;
    const now = [...above];
    can.push(now);
    show("copy", `Now ${value} may be used too. What could be made without it still can: copy the row above.`, undefined, [], false, value);
    for (let total = value; total <= target; total++) {
      const isMade = above[total]! || above[total - value]!;
      if (isAsked(i + 1, values.length)) r.decide({ ask: `Can ${total} be made with ${values.slice(0, i + 1).join(", ")}?`, options: ["Yes", "No"], right: isMade ? "Yes" : "No", rule: `Without the ${value}, look at ${total} in the row above. With it, ${total - value} is left to make: look at that in the row above.` });
      now[total] = isMade;
      r.count("Cells worked out");
      show("cell", `${total}: without the ${value}, ${above[total] ? "yes" : "no"}. With it, ${total - value} must be made without it: ${above[total - value] ? "yes" : "no"}. So ${isMade ? "it can" : "it can't"}.`, total, [total, total - value], false, value);
    }
  }
  const isMade = can.at(-1)![target]!;
  show("done", isMade ? `The last cell says yes: some of them add up to ${target}.` : `The last cell says no: none of them add up to ${target}.`, target, [], true);
  return { steps: r.steps, decisions: r.decisions, result: isMade ? "True" : "False", todo: [`target ${target}`] };
}
