import { saidOf, type Operation } from "./block.ts";
import { Recorder, times, type Mark, type Moves, type Net, type Run } from "./record.ts";
import { toDo } from "./structures.ts";

interface Node { id: number; key: number; left: Node | null; right: Node | null; height: number }
const heightOf = (node: Node | null) => node?.height ?? 0;

/** The tree with each node at its level, and from the left in the order of its key. */
function net(root: Node | null, marks: Record<number, Mark>, hasHeights: boolean): Net {
  const nodes: Net["nodes"] = [];
  const links: Net["links"] = [];
  const walk = (node: Node | null, y: number, parent?: Node) => {
    if (!node) return;
    walk(node.left, y + 1, node);
    nodes.push({ id: node.id, value: node.key, x: nodes.length, y, mark: marks[node.id], ...(hasHeights ? { note: String(node.height) } : {}) });
    if (parent) links.push({ from: parent.id, to: node.id });
    walk(node.right, y + 1, node);
  };
  walk(root, 0);
  return { as: "tree", name: "tree", nodes, links };
}
/** The nodes a search looks at: down to the key, or to where it would be. */
function wayTo(root: Node | null, key: number): Node[] {
  const way: Node[] = [];
  for (let node = root; node; node = key < node.key ? node.left : node.right) {
    way.push(node);
    if (node.key === key) break;
  }
  return way;
}
const down = (key: number, node: Node) => (key < node.key ? node.left : node.right);
const turnOf = (key: number, { key: at }: Node, more = "") => `Is ${key} the key ${at}? ${key === at ? "Yes." : `No, it is ${key < at ? "less: go left" : "more: go right"}${more}.`}`;

const THERE = "None: it is in the tree already";
const HOW = { leaf: "It has no child: it just goes", child: "Its only child takes its place", two: "Another key moves into its node" };

export function searchTree({ operations }: { operations: Operation[] }): Run {
  const r = new Recorder("bst", "Keys looked at");
  let root: Node | null = null;
  const got: string[] = [];
  let ids = 0;
  const show = (line: string, say: string, marks: Record<number, Mark> = {}, moved?: Moves) => r.step(line, say, [], { net: net(root, marks, false), ...(moved ? { moved } : {}) });
  show("start", `An empty tree. Less than a node's key goes on its left, more on its right. ${toDo(operations)}`);
  for (const [doing, { does, key }] of operations.entries()) {
    r.doing = doing;
    const way = wayTo(root, key);
    const end = way.at(-1);
    const node = end?.key === key ? end : null;
    if (end) {
      r.decide(does === "put"
        ? { ask: `Next: put ${key}. Under which node does it go? Tap it.`, pick: "n", options: [THERE], right: node ? THERE : `n:${end.id}`, rule: `Start at the top. Go left where ${key} is less than the key, and right where it is more, until there is no node on that side.` }
        : { ask: `Next: ${saidOf({ does, key })}. At which node does the search end? Tap it.`, pick: "n", right: `n:${end.id}`, rule: `Start at the top. Go left where ${key} is less than the key, and right where it is more, until it is found or there is no node on that side.` });
    }
    for (const each of way) {
      r.count("Keys looked at");
      show("compare", turnOf(key, each, down(key, each) ? "" : ", where there is no node"), { [each.id]: "lit" });
    }
    if (does === "get") {
      got.push(node ? "True" : "False");
      show("get", node ? `${key} is in the tree.` : `${key} isn't in the tree.`, node ? { [node.id]: "done" } : {});
    } else if (does === "put") {
      if (node) show("there", `${key} is in the tree already: nothing changes.`, { [node.id]: "done" });
      else {
        const added: Node = { id: ids++, key, left: null, right: null, height: 1 };
        if (!end) root = added;
        else if (key < end.key) end.left = added;
        else end.right = added;
        show("add", end ? `${key} goes on the ${key < end.key ? "left" : "right"} of ${end.key}.` : `${key} is the first: it goes at the top.`, { [added.id]: "lit" });
      }
    } else if (!node) show("absent", `${key} isn't in the tree: nothing changes.`);
    else {
      const isFull = node.left !== null && node.right !== null;
      r.decide({ ask: `${key} is found. How is it taken out?`, options: Object.values(HOW), right: isFull ? HOW.two : node.left || node.right ? HOW.child : HOW.leaf, rule: "It depends on how many children the node has. One child can move up as it is; two can't both take one place." });
      let out = node;
      let parent = way.at(-2) ?? null;
      if (isFull) {
        let [above, least] = [node, node.right!];
        while (least.left) [above, least] = [least, least.left];
        let most = node.left!;
        while (most.right) most = most.right;
        show("two", `${key} has two children. A key that keeps the order must move into its node.`, { [node.id]: "lit" });
        r.decide({ ask: `${key} has two children. Which key moves into its node? Tap it.`, pick: "n", right: `n:${least.id}`, fine: [`n:${most.id}`], note: "It keeps the order just as well, but the code takes the least key on the right.", rule: "It must be more than all on the left and less than all on the right: the least key of the right side." });
        show("least", `Right once, then left as far as it goes: ${least.key} is the least key that is more than ${key}.`, { [node.id]: "lit", [least.id]: "lit" });
        const old = { ...least };
        node.key = least.key;
        show("copy", `${old.key} is copied into the node of ${key}. Now ${old.key} is there twice: the old one goes.`, { [node.id]: "lit", [least.id]: "dim" }, { [`n:${node.id}`]: `n:${least.id}` });
        [out, parent] = [least, above];
      }
      const child: Node | null = out.left ?? out.right;
      const from = parent as Node | null;
      if (!from) root = child;
      else if (from.left === out) from.left = child;
      else from.right = child;
      show("out", child ? `${child.key} takes its place${child.left || child.right ? ", with all that is under it" : ""}.` : `It has no child, so it just goes${root ? "" : ": the tree is empty"}.`, child ? { [child.id]: "lit" } : {});
    }
  }
  return { steps: r.steps, decisions: r.decisions, result: got.join(" "), todo: operations.map(saidOf) };
}

const [RIGHT, LEFT, LEFT_RIGHT, RIGHT_LEFT] = ["One rotation right", "One rotation left", "Left, then right", "Right, then left"] as const;
const BALANCED = "None: it is still balanced";
export function avlTree({ operations }: { operations: Operation[] }): Run {
  const r = new Recorder("avl", "Keys looked at", "Rotations");
  let root: Node | null = null;
  let ids = 0;
  const show = (line: string, say: string, marks: Record<number, Mark> = {}) => r.step(line, say, [], { net: net(root, marks, true) });
  const update = (node: Node) => (node.height = 1 + Math.max(heightOf(node.left), heightOf(node.right)));
  /** Turns the link between a node and its child on that side round, and hangs the child where the node was. */
  const rotate = (node: Node, parent: Node | null, isRight: boolean): Node => {
    const up = (isRight ? node.left : node.right)!;
    if (isRight) [node.left, up.right] = [up.right, node];
    else [node.right, up.left] = [up.left, node];
    update(node);
    update(up);
    if (!parent) root = up;
    else if (parent.left === node) parent.left = up;
    else parent.right = up;
    r.count("Rotations");
    show(isRight ? "right" : "left", `Rotate ${isRight ? "right" : "left"}: ${up.key} moves up, and ${node.key} goes under it on the ${isRight ? "right" : "left"}.`, { [up.id]: "lit", [node.id]: "lit" });
    return up;
  };
  show("start", `An empty tree. The number beside a node will be its height. No node's two sides may differ by more than 1. ${toDo(operations)}`);
  for (const [doing, { key }] of operations.entries()) {
    r.doing = doing;
    const way = wayTo(root, key);
    for (const node of way) {
      r.count("Keys looked at");
      show("compare", turnOf(key, node, down(key, node) ? "" : ", where there is no node"), { [node.id]: "lit" });
    }
    const end = way.at(-1);
    if (end?.key === key) {
      show("there", `${key} is in the tree already: nothing changes.`, { [end.id]: "done" });
      continue;
    }
    const added: Node = { id: ids++, key, left: null, right: null, height: 1 };
    if (!end) root = added;
    else if (key < end.key) end.left = added;
    else end.right = added;
    show("add", end ? `${key} goes on the ${key < end.key ? "left" : "right"} of ${end.key}. Now back up, to see whether each node is still balanced.` : `${key} is the first: it goes at the top.`, { [added.id]: "lit" });
    // Which node will be out of balance, worked out on the heights as they will be.
    let high = 1;
    const tilted = way.toReversed().find((node) => {
      const other = heightOf(key < node.key ? node.right : node.left);
      if (high - other > 1) return true;
      high = 1 + Math.max(high, other);
      return false;
    });
    // Under two nodes nothing can be out of balance.
    if (way.length > 1) r.decide({ ask: `Going up from ${key}, which node is the first whose sides differ by 2? Tap it.`, pick: "n", options: [BALANCED], right: tilted ? `n:${tilted.id}` : BALANCED, rule: "A side is as high as its longest way down, and 0 with no node. The numbers above the new key aren't up to date yet." });
    for (let i = way.length - 1; i >= 0; i--) {
      const node = way[i]!;
      const parent = way[i - 1] ?? null;
      update(node);
      const [left, right] = [heightOf(node.left), heightOf(node.right)];
      const isOff = Math.abs(left - right) > 1;
      show("tilt", `${node.key}: ${left} high on its left and ${right} on its right. ${isOff ? "That is 2 apart: too much." : "Balanced."}`, { [node.id]: "lit" });
      if (!isOff) continue;
      const isLeft = left > right;
      const child = (isLeft ? node.left : node.right)!;
      const isBent = isLeft ? key > child.key : key < child.key;
      r.decide({ ask: `What puts ${node.key} back in balance?`, options: [RIGHT, LEFT, LEFT_RIGHT, RIGHT_LEFT], right: isLeft ? (isBent ? LEFT_RIGHT : RIGHT) : isBent ? RIGHT_LEFT : LEFT, rule: "A rotation goes away from the high side. If the new key is on the inner side of the child, the child is rotated the other way first." });
      if (isBent) rotate(child, node, !isLeft);
      const up = rotate(node, parent, isLeft);
      r.steps.at(-1)!.say += i ? ` This part is ${times(up.height, "level")} high, as it was before ${key} came: nothing above it changes.` : "";
      break;
    }
  }
  return { steps: r.steps, decisions: r.decisions, result: "", todo: operations.map(saidOf) };
}
