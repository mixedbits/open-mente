import { Recorder, row, times, type Mark, type Net, type Run } from "./record.ts";
import { choices } from "./tables.ts";

/** The calls a function makes to itself, as a tree: one stands in its place from when it is made on. */
class Calls {
  readonly #all: { id: number; value: string | number; from?: number; level: number; note?: string }[] = [];
  readonly #nets: Net[] = [];
  readonly #open: number[] = [];
  enter(value: string | number) {
    const from = this.#open.at(-1);
    this.#open.push(this.#all.length);
    this.#all.push({ id: this.#all.length, value, ...(from === undefined ? {} : { from }), level: this.#open.length - 1 });
  }
  /** What the call that is under way gives back. */
  give(value: number) {
    this.#all[this.#open.at(-1)!]!.note = String(value);
  }
  leave() {
    this.#open.pop();
  }
  get caller() {
    return this.#open.length > 1 ? this.#all[this.#open.at(-2)!]!.value : undefined;
  }
  net(): Net {
    const mark = (id: number): Mark | undefined => (id === this.#open.at(-1) ? "lit" : this.#open.includes(id) ? undefined : "done");
    const net: Net = {
      as: "calls", name: "calls",
      nodes: this.#all.map(({ id, value, level, note }) => ({ id, value, x: 0, y: level, mark: mark(id), ...(note === undefined ? {} : { note }) })),
      links: this.#all.flatMap(({ id, from }) => (from === undefined ? [] : [{ from, to: id }])),
    };
    this.#nets.push(net);
    return net;
  }
  /** Once all are known: each above the middle of those it makes, so that none moves when another is made. */
  settle() {
    const at: number[] = [];
    let leaves = 0;
    const go = (id: number): number => {
      const under = this.#all.filter(({ from }) => from === id).map((each) => go(each.id));
      return (at[id] = under.length ? (under[0]! + under.at(-1)!) / 2 : leaves++);
    };
    go(0);
    for (const { nodes } of this.#nets) for (const node of nodes) node.x = at[node.id]!;
  }
}

const TWO_CALLS = "It makes two calls";
const IN_MEMO = "It takes the answer from memo";
const ITSELF = "It gives back n itself";
export function fibonacci({ run, n: top }: { run: "fib" | "fib-memo"; n: number }): Run {
  const hasMemo = run === "fib-memo";
  const r = new Recorder(run, "Calls");
  const calls = new Calls();
  const memo: (number | null)[] = Array<null>(top + 1).fill(null);
  const often = new Map<number, number>();
  const show = (line: string, say: string, lit?: number) => r.step(line, say, hasMemo ? [row("memo", memo, { lit: (i) => i === lit })] : [], { net: calls.net() });
  const go = (n: number): number => {
    calls.enter(n);
    if (calls.caller === undefined) show("start", `fib(0) is 0, fib(1) is 1, and each one after them is the sum of the two before it. What is fib(${n})?`);
    r.count("Calls");
    often.set(n, (often.get(n) ?? 0) + 1);
    show("call", calls.caller === undefined ? `fib(${n}) is called.` : `fib(${calls.caller}) calls fib(${n}).`);
    const known = memo[n];
    if (hasMemo && calls.caller !== undefined) r.decide({ ask: `What does fib(${n}) do?`, options: [TWO_CALLS, IN_MEMO, ITSELF], right: known != null ? IN_MEMO : n < 2 ? ITSELF : TWO_CALLS, rule: "It looks in memo first. If its n isn't there, 0 and 1 are given back as they are, and any other n takes two calls." });
    let value = n;
    if (known != null) {
      value = known;
      calls.give(value);
      show("known", `memo has the answer for ${n}: fib(${n}) gives back ${value} at once, with no calls.`, n);
    } else if (n < 2) {
      calls.give(value);
      show("base", `${n} is less than 2: fib(${n}) gives back ${n}, and makes no calls.`);
    } else {
      const [a, b] = [go(n - 1), go(n - 2)];
      value = a + b;
      r.decide({ ask: `fib(${n - 1}) and fib(${n - 2}) are done. What does fib(${n}) give back?`, options: choices(r, value, [a, b]), right: String(value), rule: `Add up what the two calls under fib(${n}) gave back: it stands below each.` });
      calls.give(value);
      if (hasMemo) memo[n] = value;
      const most = often.get(2)!;
      show("sum", `fib(${n}) gives back ${a} + ${b} = ${value}${hasMemo ? ", and memo keeps it" : ""}.${n < top ? "" : ` That took ${times(r.counts["Calls"]!, "call")}${hasMemo ? ": no sum was worked out twice" : most > 1 ? `, with fib(2) worked out ${most} times` : ""}.`}`, n);
    }
    calls.leave();
    return value;
  };
  const value = go(top);
  calls.settle();
  return { steps: r.steps, decisions: r.decisions, result: String(value) };
}

/** An empty string as Python shows it. */
const quoted = (s: string) => s || '""';
/** What is put in `out`, with the choices under way in `path`. `all`: what will be in out, in its order. `rules`: what decides the first, and each after it. */
function collector(run: "subsets" | "permutations", s: string, all: string[], rules: [string, string]) {
  const r = new Recorder(run, "Choices made");
  const calls = new Calls();
  const [path, out] = [[] as string[], [] as string[]];
  // The same at every question, and in no order: neither its place nor what is new among them tells which is next.
  const options = all.map(quoted).map((each, i) => ({ each, by: Math.imul(i + 1, 2654435761) >>> 0 })).sort((a, b) => a.by - b.by).map(({ each }) => each);
  const show = (line: string, say: string) => r.step(line, say, [row("path", [...s].map((_, i) => path[i] ?? null)), { ...row("out", out.map(quoted), { lit: (i) => line === "out" && i === out.length - 1 }), room: all.length }], { net: calls.net() });
  const askNext = () => {
    const at = out.length;
    if (at < all.length && all.length > 1) r.decide({ ask: `What is put in out ${at ? "next" : "first"}?`, options, right: quoted(all[at]!), rule: rules[at ? 1 : 0] });
  };
  const put = () => {
    out.push(path.join(""));
    show("out", `Every choice is made: ${quoted(out.at(-1)!)} goes in out.`);
    askNext();
  };
  const finish = (): Run => {
    calls.leave();
    show("done", `All choices were tried: ${out.length} in out.`);
    calls.settle();
    return { steps: r.steps, decisions: r.decisions, result: out.map(quoted).join(" ") };
  };
  return { r, calls, path, show, askNext, put, finish };
}

export function subsets({ s }: { s: string }): Run {
  const all = Array.from({ length: 2 ** s.length }, (_, n) => [...s].filter((_, i) => !(n & (1 << (s.length - 1 - i)))).join(""));
  const { r, calls, path, show, askNext, put, finish } = collector("subsets", s, all, ["Every letter is taken before any is left out.", "The last letter that was taken is left out instead. Each letter after it is taken again first."]);
  calls.enter("go");
  show("start", `Find every way to take some of the letters of ${s}. Each letter is taken first, and then left out: a call for each.`);
  askNext();
  const go = (i: number) => {
    if (i === s.length) return put();
    path.push(s[i]!);
    r.count("Choices made");
    calls.enter(`+${s[i]}`);
    show("with", `Take ${s[i]}: it goes on path, and a call decides on what is left.`);
    go(i + 1);
    calls.leave();
    path.pop();
    r.count("Choices made");
    calls.enter(`−${s[i]}`);
    show("without", `Back at the choice about ${s[i]}: it comes off path, and a call goes on without it.`);
    go(i + 1);
    calls.leave();
  };
  go(0);
  return finish();
}

export function permutations({ s }: { s: string }): Run {
  const orders = (left: string): string[] => (left ? [...left].flatMap((letter, i) => orders(left.slice(0, i) + left.slice(i + 1)).map((rest) => letter + rest)) : [""]);
  const { r, calls, path, show, askNext, put, finish } = collector("permutations", s, orders(s), [`Each place on path takes the first letter of ${s} that isn't on it yet.`, `Letters come off the end of path until one can be changed for a letter later in ${s} that isn't on path. Then the first ones that are left fill it up.`]);
  calls.enter("go");
  show("start", `Find every order of the letters of ${s}. Each call puts one more letter on path, tries all that can follow it, and takes it off again.`);
  askNext();
  const go = () => {
    if (path.length === s.length) return put();
    for (const letter of s) {
      if (path.includes(letter)) continue;
      path.push(letter);
      r.count("Choices made");
      calls.enter(letter);
      show("put", `${letter} isn't on path yet: it goes on, in place ${path.length - 1}.`);
      go();
      calls.leave();
      path.pop();
      show("back", `All that starts with ${[...path, letter].join("")} is done: ${letter} comes off path.`);
    }
  };
  go();
  return finish();
}

const NO_COLUMN = "None: back to the row above";
const NO_WAY = "None: no way is left";
export function queens({ n }: { n: number }): Run {
  const r = new Recorder("queens", "Squares tried");
  const columns: number[] = [];
  const places = Array.from({ length: n }, (_, i) => i);
  const attackersOf = (column: number) => columns.flatMap((c, i) => (c === column || Math.abs(c - column) === columns.length - i ? [i] : []));
  /** `tried`: the squares of the row under way that are attacked. */
  const show = (line: string, say: string, tried: number[] = [], lit?: number, by: number[] = []) => {
    const now = columns.length;
    r.step(line, say, [], { grid: {
      name: "board", down: places, across: places,
      cells: places.map((i) => places.map((j) => (columns[i] === j ? "Q" : i === now && tried.includes(j) ? "×" : null))),
      marks: places.map((i) => places.map((j): Mark | undefined => ((line === "put" ? i === now - 1 : i === now) && j === lit ? "lit" : columns[i] === j && (by.includes(i) || line === "done") ? "done" : undefined))),
    } });
  };
  const askWhere = (from: number) => {
    const none = columns.length ? NO_COLUMN : NO_WAY;
    const free = places.slice(from).find((j) => !attackersOf(j).length);
    r.decide({
      ask: `The columns are tried from ${from} on. Where does the queen of row ${columns.length} go?`,
      options: [...places.slice(from).map((j) => `Column ${j}`), none],
      right: free === undefined ? none : `Column ${free}`,
      rule: `Try the columns from ${from} on, and take the first that no queen above attacks: none in the same column, and none on a diagonal.`,
    });
  };
  show("start", `Put ${n} queens on the board, one in each row, so that none attacks another: along a column or a diagonal. Each row tries its columns from 0 on, and takes the first that isn't attacked.`);
  const go = (): boolean => {
    const at = columns.length;
    if (at === n) return true;
    const tried: number[] = [];
    askWhere(0);
    for (const j of places) {
      r.count("Squares tried");
      const by = attackersOf(j);
      if (by.length) {
        tried.push(j);
        show("check", `Row ${at}, column ${j} is attacked by the ${by.length > 1 ? `queens in rows ${by.slice(0, -1).join(", ")} and ${by.at(-1)}` : `queen in row ${by[0]}`}.`, tried, j, by);
        continue;
      }
      columns.push(j);
      show("put", `Row ${at}, column ${j}: no queen attacks it, so one goes there.`, [], j);
      if (go()) return true;
      columns.pop();
      tried.push(j);
      show("back", `With a queen there the rows below can't be filled: the one in row ${at}, column ${j} is taken back.`, tried, j);
      if (j < n - 1) askWhere(j + 1);
    }
    show("stuck", at ? `Row ${at} has no square left: back to row ${at - 1}.` : "Row 0 has no square left either.", tried);
    return false;
  };
  const isFound = go();
  show("done", isFound ? `Every row has its queen: columns ${columns.join(", ")}.` : `Every way was tried: ${n} queens can't stand on this board.`);
  return { steps: r.steps, decisions: r.decisions, result: isFound ? columns.join(" ") : "None" };
}
