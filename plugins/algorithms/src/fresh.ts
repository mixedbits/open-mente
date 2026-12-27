import { readBlock, type Asked } from "./block.ts";
import type { Algorithm } from "./code.ts";

/** A new input for an algorithm, of a size to work through by hand. `chance` gives numbers from 0 up to 1. */
export function freshBlock(run: Algorithm, chance: () => number = Math.random): string {
  const from = (least: number, most: number) => least + Math.floor(chance() * (most - least + 1));
  const some = (count: number, least: number, most: number) => Array.from({ length: count }, () => from(least, most));
  const inOrder = () => [...new Set(some(12, 1, 40))].sort((x, y) => x - y);
  /** Numbers that all differ. */
  const each = (count: number, least: number, most: number) => {
    const left = Array.from({ length: most - least + 1 }, (_, i) => least + i);
    return Array.from({ length: count }, () => left.splice(from(0, left.length - 1), 1)[0]!);
  };
  const rows = (): string => {
    switch (run) {
      case "counting":
        return `input: ${some(6, 0, 5).join(" ")}`;
      case "radix":
        return `input: ${some(6, 1, 199).join(" ")}`;
      case "binary-search": {
        const a = inOrder();
        return `input: ${a.join(" ")}\ntarget: ${chance() < 0.75 ? a[from(0, a.length - 1)] : from(1, 40)}`;
      }
      case "pair-sum": {
        const a = inOrder();
        const i = from(0, a.length - 2);
        return `input: ${a.join(" ")}\ntarget: ${a[i]! + a[from(i + 1, a.length - 1)]!}`;
      }
      case "window-sum":
        return `size: 3\ninput: ${some(8, 1, 12).join(" ")}`;
      case "longest-unique":
        return `input: ${some(9, 0, 4).map((i) => "abcde"[i]).join("")}`;
      case "hash-chaining":
      case "hash-probing": {
        // Keys that meet: with none, there is nothing to see.
        const [slot, first] = [from(0, 6), from(1, 4)];
        const keys = [slot + 7 * first, slot + 7 * (first + from(1, 4)), from(1, 60), slot + 1 + 7 * from(1, 7)];
        return `size: 7\ninput: ${keys.join(" ")} delete ${keys[0]} get ${keys[1]} ${from(1, 60)}`;
      }
      case "linked-list": {
        const [a, b, c, d, not] = each(5, 1, 99);
        return `input: ${a} ${b} ${c} ${d} get ${[a, b, c, not][from(0, 3)]} delete ${[a, b, c, d][from(0, 3)]} delete ${chance() < 0.5 ? not : c}`;
      }
      case "reverse-list":
        return `input: ${each(5, 1, 99).join(" ")}`;
      case "brackets": {
        let s = "";
        for (let i = 0; i < 4; i++) {
          const pair = ["()", "[]", "{}"][from(0, 2)]!;
          s = [`${pair[0]}${s}${pair[1]}`, s + pair, pair + s][from(0, 2)]!;
        }
        const at = from(0, s.length - 1);
        return `input: ${chance() < 0.5 ? s : s.slice(0, at) + "()[]{}"[from(0, 5)] + s.slice(at + 1)}`;
      }
      case "queue": {
        const [a, b, c, d, e, f, g] = each(7, 1, 99);
        return `size: 4\ninput: ${a} ${b} ${c} pop ${d} pop ${e} ${f} ${g} pop`;
      }
      case "bst": {
        // The middle one first, so that it has two children.
        const keys = each(7, 1, 99).sort((x, y) => x - y);
        const [top] = keys.splice(3, 1);
        const others = each(6, 0, 5).map((i) => keys[i]!);
        return `input: ${top} ${others.join(" ")} get ${chance() < 0.5 ? others[from(0, 5)] : from(1, 99)} delete ${others[from(0, 5)]} delete ${top}`;
      }
      case "avl": {
        // The first three always need a rotation.
        const [first, ...left] = each(7, 1, 99);
        const [low, mid, high] = [first!, left[0]!, left[1]!].sort((x, y) => x - y);
        return `input: ${[[low, mid, high], [low, high, mid], [high, mid, low], [high, low, mid]][from(0, 3)]!.join(" ")} ${left.slice(2).join(" ")}`;
      }
      case "heap":
        return `input: ${each(6, 1, 99).join(" ")} pop pop`;
      case "bfs":
      case "dfs":
      case "dijkstra":
      case "bellman-ford": {
        // Each node after the first is joined to one before it, so all are reached; and some more edges.
        const names = [..."ABCDEF"].slice(0, run === "bellman-ford" ? 5 : 6);
        const pairs = names.slice(1).map((to, i) => `${names[from(0, i)]}-${to}`);
        const others = names.flatMap((a, i) => names.slice(i + 1).map((b) => `${a}-${b}`)).filter((pair) => !pairs.includes(pair));
        const all = [...pairs, ...each(3, 0, others.length - 1).map((i) => others[i]!)];
        const mixed = each(all.length, 0, all.length - 1).map((i) => all[i]!);
        // One way from the earlier letter to the later there is no cycle, so a weight may be less than 0.
        return `start: A\ninput: ${mixed.map((pair) => (run === "bellman-ford" ? `${pair.replace("-", ">")}:${from(-3, 9)}` : run === "dijkstra" ? `${pair}:${from(1, 9)}` : pair)).join(" ")}`;
      }
      case "coins":
        return `target: ${from(7, 11)}\ninput: ${(chance() < 0.7 ? [1, ...each(2, 2, 6)] : each(3, 2, 7)).sort((x, y) => x - y).join(" ")}`;
      case "rods":
        return `input: ${each(5, 1, 14).sort((x, y) => x - y).join(" ")}`;
      case "lis":
        return `input: ${each(7, 1, 30).join(" ")}`;
      case "lcs": {
        const word = (count: number) => some(count, 0, 3).map((i) => "ABCD"[i]).join("");
        return `input: ${word(5)} ${word(5)}`;
      }
      case "subset-sum":
        return `target: ${from(7, 10)}\ninput: ${each(4, 1, 7).join(" ")}`;
      case "fib":
      case "queens":
        return `input: ${from(3, 5)}`;
      case "fib-memo":
        return `input: ${from(4, 6)}`;
      case "subsets":
      case "permutations": {
        const letters = each(3, 0, 25).map((i) => "abcdefghijklmnopqrstuvwxyz"[i]);
        return `input: ${(run === "subsets" ? letters.sort() : letters).join("")}`;
      }
      default:
        return `input: ${some(6, 1, 20).join(" ")}`;
    }
  };
  return `run: ${run}\n${rows()}`;
}

/** Another input than the one there is, for the same algorithm. */
export function otherBlock(asked: Asked): string {
  const block = freshBlock(asked.run);
  return JSON.stringify(readBlock(block)) === JSON.stringify(asked) ? otherBlock(asked) : block;
}
