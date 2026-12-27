import { saidOf, type Asked, type Operation } from "./block.ts";
import { held, only, Recorder, row, times, type Mark, type Moves, type Net, type Run } from "./record.ts";

const finished = (r: Recorder, result: string, todo?: string[]): Run => ({ steps: r.steps, decisions: r.decisions, result, ...(todo ? { todo } : {}) });
type With<Name extends Asked["run"]> = Extract<Asked, { run: Name }>;
export const toDo = (operations: Parameters<typeof saidOf>[0][]) => `To do: ${operations.map(saidOf).join(", ")}.`;

interface Linked { id: number; key: number }
const OFF_THE_END = "It runs off the end";
const HEAD_MOVES = "None: head moves on";

export function linkedList({ operations }: { operations: Operation[] }): Run {
  const r = new Recorder("linked-list", "Nodes looked at");
  let list: Linked[] = [];
  const got: string[] = [];
  let ids = 0;
  /** `out` is a node that no other points to any more, drawn where it was. */
  const show = (line: string, say: string, marks: Record<number, Mark> = {}, at: Net["at"] = {}, out?: Linked) => {
    const stays = list.filter((node) => node !== out);
    const next = (i: number) => list.slice(i + 1).find((node) => node !== out)?.id ?? null;
    r.step(line, say, [], { net: {
      as: "chain", name: "list",
      nodes: list.map(({ id, key }, x) => ({ id, value: key, x, y: 0, mark: marks[id] })),
      links: list.map(({ id }, i) => ({ from: id, to: next(i), ...(next(i) === null ? { side: "right" as const } : {}), mark: marks[id] === "dim" ? "dim" : undefined })),
      at: { head: stays[0]?.id ?? null, ...at },
    } });
  };
  show("start", `An empty list. A key is put in at the front. ${toDo(operations)}`);
  for (const [doing, { does, key }] of operations.entries()) {
    r.doing = doing;
    if (does === "put") {
      const old = list[0];
      list = [{ id: ids++, key }, ...list];
      show("put", `${key} goes in at the front: ${old ? `its next is ${old.key}, the old head` : "it is the only node, so its next is None"}. Nothing else is looked at.`, { [list[0]!.id]: "lit" });
      continue;
    }
    const at = list.findIndex((node) => node.key === key);
    if (list.length) r.decide({ ask: `Next: ${saidOf({ does, key })}. At which node does the search end? Tap it.`, pick: "n", options: [OFF_THE_END], right: at < 0 ? OFF_THE_END : `n:${list[at]!.id}`, rule: `Start at head and follow next, until a node has the key ${key} or there is no next.` });
    const isGet = does === "get";
    show(isGet ? "look" : "begin", `${isGet ? "Look for" : "Delete"} ${key}: ${list.length ? "a list can only be searched from its head on." : "the list is empty."}`, {}, isGet ? { node: list[0]?.id ?? null } : { before: null, node: list[0]?.id ?? null });
    const seen = at < 0 ? list : list.slice(0, at + 1);
    // Where it is found, what is before it is asked, so `before` isn't shown.
    seen.forEach((node, i) => {
      r.count("Nodes looked at");
      show(isGet ? "compare" : "check", `Is ${node.key} the key ${key}? ${i === at ? "Yes." : list[i + 1] ? "No: on to the next." : "No, and there is no next."}`, { [node.id]: "lit" }, isGet ? { node: node.id } : { ...(i === at ? {} : { before: list[i - 1]?.id ?? null }), node: node.id });
    });
    const node = list[at];
    if (isGet) {
      got.push(node ? "True" : "False");
      if (node) show("found", `${key} is in the list.`, { [node.id]: "done" }, { node: node.id });
      else show("none", `${key} isn't in the list.`, {}, { node: null });
    } else if (!node) show("absent", `${key} isn't in the list: nothing changes.`, {}, { before: list.at(-1)?.id ?? null, node: null });
    else {
      const before = list[at - 1];
      r.decide({ ask: `${key} is found. Whose next changes to take it out? Tap that node.`, pick: "n", options: [HEAD_MOVES], right: before ? `n:${before.id}` : HEAD_MOVES, rule: "The node that points to it must point past it. If no node does, it is the head." });
      if (before) show("unlink", `The next of ${before.key} is now ${list[at + 1] ? list[at + 1]!.key : "None"}: it points past the node that was found, which is out of the list.`, { [before.id]: "lit", [node.id]: "dim" }, { before: before.id, node: node.id }, node);
      else show("first", `${key} was the head: ${list[1] ? `${list[1].key} is the head now` : "the list is empty now"}.`, { [node.id]: "dim" }, { node: node.id }, node);
      list = list.filter((each) => each !== node);
    }
  }
  return finished(r, got.join(" "), operations.map(saidOf));
}

const NOTHING = "None";
export function reverseList({ a }: With<"reverse-list">): Run {
  const r = new Recorder("reverse-list", "Links turned");
  /** How many links point back already. */
  let turned = 0;
  const show = (line: string, say: string, at: NonNullable<Net["at"]>, lit?: number) => r.step(line, say, [], { net: {
    as: "chain", name: "list",
    nodes: a.map((value, x) => ({ id: x, value, x, y: 0, mark: x === lit ? "lit" : x < turned ? "done" : undefined })),
    links: a.map((_, x) => {
      const to = x < turned ? x - 1 : x + 1;
      return { from: x, to: to < 0 || to >= a.length ? null : to, ...(to < 0 ? { side: "left" as const } : to >= a.length ? { side: "right" as const } : {}), mark: x < turned ? "done" : undefined };
    }),
    at,
  } });
  const name = (i: number) => (a[i] === undefined ? "None" : String(a[i]));
  const place = (i: number) => (i < 0 || i >= a.length ? null : i);
  show("start", "Turn every link round, in one walk and with no second list.", { head: 0 });
  for (let i = 0; i < a.length; i++) {
    show("after", `Keep the rest of the list in after${i + 1 < a.length ? `, from ${a[i + 1]} on` : ": it is None"}. The link that leads there is about to turn.`, { node: i, after: place(i + 1) }, i);
    r.decide({ ask: `The link of ${a[i]} turns. Which node does it point to then? Tap it.`, pick: "n", options: [NOTHING], right: i ? `n:${i - 1}` : NOTHING, rule: "It turns round, to the node that came just before it in the list. The first one has none." });
    turned++;
    r.count("Links turned");
    show("turn", `${a[i]} now points back to ${name(i - 1)}.`, { before: place(i - 1), node: i, after: place(i + 1) }, i);
    show("on", i + 1 < a.length ? `One node on: node is ${a[i + 1]}.` : "One node on: node is None, so the walk is over.", { before: i, node: place(i + 1) });
  }
  show("done", `${name(a.length - 1)} was the last node and is the head now.`, { head: a.length - 1 });
  return finished(r, [...a].reverse().join(" "));
}

const OPENS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
const [PUSH, POP, STOP] = ["Push it", "Pop the top", "Stop: they don't match"];
export function brackets({ s }: With<"brackets">): Run {
  const r = new Recorder("brackets", "Brackets read");
  const stack: string[] = [];
  const all = [...s];
  const show = (line: string, say: string, i?: number, isRight?: boolean, moved: Moves = {}) => r.step(line, say, [
    row("s", all, { lit: (k) => k === i, done: (k) => isRight === true || (i !== undefined && k < i) }),
    row("stack", all.map((_, k) => stack[k] ?? null), { lit: (k) => k === stack.length - 1 }),
  ], { moved });
  show("start", "An opening bracket waits on the stack. A closing one must match the one on top, the last that opened.");
  for (const [i, ch] of all.entries()) {
    const top = stack.at(-1);
    const isOpen = !OPENS[ch];
    r.decide({ ask: `Next is ${ch} at place ${i}. What does the code do?`, options: [PUSH!, POP!, STOP!], right: isOpen ? PUSH! : top === OPENS[ch] ? POP! : STOP!, rule: "An opening bracket goes on the stack. A closing one takes off the top if that is its own kind, and nothing else will do." });
    r.count("Brackets read");
    if (isOpen) {
      stack.push(ch);
      show("push", `${ch} opens: it goes on top of the stack.`, i, undefined, { [`r1:${stack.length - 1}`]: `r0:${i}` });
    } else if (top === OPENS[ch]) {
      stack.pop();
      show("pop", `${ch} closes the ${top} on top of the stack, which comes off.`, i);
    } else {
      show("wrong", top ? `${ch} can't close ${top}, which opened last: they don't match.` : `${ch} closes nothing, since the stack is empty: they don't match.`, i);
      return finished(r, "False");
    }
  }
  r.decide({ ask: "Every bracket is read. Do they match?", options: ["Yes", "No"], right: stack.length ? "No" : "Yes", rule: "What is still on the stack was opened and never closed." });
  show("done", stack.length ? `${times(stack.length, "bracket")} never closed: they don't match.` : "The stack is empty: every bracket has its match.", undefined, !stack.length);
  return finished(r, stack.length ? "False" : "True");
}

const FULL = "Nowhere: it is full";
const EMPTY = "None: it is empty";
export function queue({ operations, size }: With<"queue">): Run {
  const r = new Recorder("queue", "Put in", "Taken out");
  const slots: (number | null)[] = Array(size).fill(null);
  let [head, count] = [0, 0];
  const got: string[] = [];
  const show = (line: string, say: string, i?: number, x: number | null = null, moved: Moves = {}) => r.step(line, say, [row("slots", slots, { lit: (k) => k === i }, { head }), held("x", x)], { moved });
  show("start", `An empty queue with ${size} slots. The first one in is the first one out. ${toDo(operations)}`);
  for (const [doing, operation] of operations.entries()) {
    r.doing = doing;
    if (operation.does === "put") {
      const end = (head + count) % size;
      r.decide({ ask: `Next: put ${operation.key}. Which slot does it go in? Tap it.`, pick: "r0", options: [FULL], right: count === size ? FULL : `r0:${end}`, rule: "It goes just after the last one in, counted from head. After the last slot comes slot 0." });
      if (count === size) {
        show("full", `All ${size} slots are in use: ${operation.key} can't go in. A real queue grows before that.`);
        continue;
      }
      slots[end] = operation.key;
      r.count("Put in");
      show("add", `${count ? `head is ${head} and there ${count === 1 ? "is" : "are"} ${count} in it` : `It is empty and head is ${head}`}: ${operation.key} goes in slot ${end}${head + count >= size ? ", round the end" : ""}.`, end);
      count++;
    } else {
      r.decide({ ask: "Next: pop. Which slot does it take from? Tap it.", pick: "r0", options: [EMPTY], right: count ? `r0:${head}` : EMPTY, rule: "It takes the one that has waited longest: head says where that is." });
      if (!count) {
        got.push("None");
        show("empty", "Nothing is in the queue: pop gives None.");
        continue;
      }
      const x = slots[head]!;
      slots[head] = null;
      r.count("Taken out");
      show("take", `${x} has waited longest: it comes out of slot ${head}.`, head, x, { "r1:0": `r0:${head}` });
      head = (head + 1) % size;
      count--;
      got.push(String(x));
      show("move", `head moves on to slot ${head}${head ? "" : ", round the end"}. No other value moves.`);
    }
  }
  return finished(r, got.join(" "), operations.map(saidOf));
}

/** Where each place of a heap stands in its tree: its level, and how far along that. */
const inTree = (i: number) => {
  const y = Math.floor(Math.log2(i + 1));
  return { y, x: (i + 1 - 2 ** y + 0.5) / 2 ** y };
};
export function heap({ operations }: With<"heap">): Run {
  const r = new Recorder("heap", "Comparisons", "Swaps");
  const a: Linked[] = [];
  const got: string[] = [];
  const most = operations.filter(({ does }) => does === "put").length;
  let ids = 0;
  const show = (line: string, say: string, lit: number[] = [], last: Linked | null = null, moved: Moves = {}) => r.step(line, say, [
    row("heap", Array.from({ length: most }, (_, i) => a[i]?.key ?? null), { lit: only(...lit) }), held("last", last?.key ?? null),
  ], { moved, net: {
    as: "heap", name: "tree",
    nodes: a.map(({ id, key }, i) => ({ id, value: key, ...inTree(i), mark: lit.includes(i) ? "lit" : undefined })),
    links: a.slice(1).map(({ id }, k) => ({ from: a[k >> 1]!.id, to: id })),
  } });
  const swap = (i: number, j: number): Moves => {
    [a[i], a[j]] = [a[j]!, a[i]!];
    r.count("Swaps");
    return { [`r0:${i}`]: `r0:${j}`, [`r0:${j}`]: `r0:${i}` };
  };
  /** Asked with the value at `from`, before it goes up or down to `to`. */
  const askEnd = (from: number, to: number, isUp: boolean) => r.decide({ ask: `${a[from]!.key} is at the ${isUp ? "end" : "top"}. Where does it end up? Tap the node that is there now.`, pick: "n", right: `n:${a[to]!.id}`,
    rule: isUp ? "It swaps with its parent as long as it is less than that one." : "It swaps with its smaller child as long as it is more than that one. Of two equal children, the left one goes up." });
  show("start", `An empty heap: a list drawn as a tree, where no parent is more than its children. ${toDo(operations)}`);
  for (const [doing, operation] of operations.entries()) {
    r.doing = doing;
    if (operation.does === "put") {
      let i = a.push({ id: ids++, key: operation.key }) - 1;
      show("add", `${operation.key} goes at the end of the list, the next free place in the tree.`, [i]);
      let to = i;
      while (to > 0 && operation.key < a[(to - 1) >> 1]!.key) to = (to - 1) >> 1;
      if (i) askEnd(i, to, true);
      while (i > 0) {
        const up = (i - 1) >> 1;
        r.count("Comparisons");
        const isLess = a[i]!.key < a[up]!.key;
        show("up", `Is ${a[i]!.key} less than its parent ${a[up]!.key}? ${isLess ? "Yes: they swap." : "No: it stays."}`, [i, up]);
        if (!isLess) break;
        const moved = swap(i, up);
        i = up;
        show("rise", `${a[i]!.key} is now at place ${i}${i ? "" : ", the top"}.`, [i], null, moved);
      }
      continue;
    }
    const least = a[0]!;
    got.push(String(least.key));
    const last = a.pop()!;
    if (!a.length) {
      show("take", `${least.key} is the only one: it comes out.`);
      show("only", `pop gives ${least.key}, and the heap is empty.`);
      continue;
    }
    show("take", `The least is at the top: ${least.key}. ${last.key} comes off the end of the list, to fill its place.`, [0], last, { "r1:0": `r0:${a.length}` });
    a[0] = last;
    show("top", `${last.key} goes to the top, where it may be too large.`, [0], null, { "r0:0": "r1:0", [`n:${last.id}`]: "r1:0" });
    const childOf = (i: number) => (a[2 * i + 2] && a[2 * i + 2]!.key < a[2 * i + 1]!.key ? 2 * i + 2 : 2 * i + 1);
    let to = 0;
    // `a[to]` isn't moved here: what goes down is `last`, whatever stands on the way.
    while (a[2 * to + 1] && last.key > a[childOf(to)]!.key) to = childOf(to);
    if (a.length > 1) askEnd(0, to, false);
    let i = 0;
    while (a[2 * i + 1]) {
      const child = childOf(i);
      r.count("Comparisons", a[2 * i + 2] ? 2 : 1);
      const isMore = a[i]!.key > a[child]!.key;
      show("down", `Is ${a[i]!.key} more than its ${a[2 * i + 2] ? "smaller child" : "only child"} ${a[child]!.key}? ${isMore ? "Yes: they swap." : "No: it stays."}`, [i, child]);
      if (!isMore) break;
      const moved = swap(i, child);
      i = child;
      show("sink", `${last.key} is now at place ${i}.`, [i], null, moved);
    }
    show("done", `pop gives ${least.key}.`);
  }
  return finished(r, got.join(" "), operations.map(saidOf));
}
