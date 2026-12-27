import type { Algorithm } from "./code.ts";

/** A new input for an algorithm, of a size to work through by hand. `chance` gives numbers from 0 up to 1. */
export function freshBlock(run: Algorithm, chance: () => number = Math.random): string {
  const from = (least: number, most: number) => least + Math.floor(chance() * (most - least + 1));
  const some = (count: number, least: number, most: number) => Array.from({ length: count }, () => from(least, most));
  const inOrder = () => [...new Set(some(12, 1, 40))].sort((x, y) => x - y);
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
      default:
        return `input: ${some(6, 1, 20).join(" ")}`;
    }
  };
  return `run: ${run}\n${rows()}`;
}
