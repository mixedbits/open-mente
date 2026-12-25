import { handView, readTable } from "./table.ts";

export function tables(text: string) {
  const blocks = [...text.matchAll(/^[ \t]*```interactive[ \t]*\r?\n([\s\S]*?)^[ \t]*```/gm)].map((match) => match[1]!);
  return (blocks.length ? blocks : [text]).filter((block) => /^\s*kind\s*:\s*poker\.table\s*$/im.test(block)).slice(0, 8);
}

export function inspect(block: string, step: number) {
  const table = readTable(block);
  if (table.drill) return null;
  return handView(table.hand, step === -1 ? table.hand.frames.length - 1 : step);
}

export function callEv(pot: number, cost: number, equity: number) {
  if (
    !Number.isFinite(pot) ||
    pot <= 0 ||
    !Number.isFinite(cost) ||
    cost <= 0 ||
    !Number.isFinite(pot + cost) ||
    !Number.isFinite(equity) ||
    equity < 0 ||
    equity > 1
  )
    return null;
  return { pot, cost, equity, breakEven: cost / (pot + cost), callEv: equity * (pot + cost) - cost, foldEv: 0 };
}
