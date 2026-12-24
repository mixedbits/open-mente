import { readWidget } from "@openmente/plugin-sdk";

export type Side = "black" | "white";
export type Stones = Map<string, Side>;
export interface Game {
  size: number;
  rules: "simple" | "positional";
  komi: number;
  handicap: number;
  mark: string[];
  start: Side;
  positions: Stones[];
  seen: string[];
  moves: string[];
}
export const columns = "ABCDEFGHJKLMNOPQRST";
export const other = (side: Side) => (side === "black" ? "white" : "black");
export const turn = (g: Game) => (g.moves.length % 2 ? other(g.start) : g.start);
export const current = (g: Game) => g.positions.at(-1)!;
export const points = (stones: Stones, side: Side) => [...stones.keys()].filter((p) => stones.get(p) === side);
export const ended = (g: Game) => g.moves.at(-1) === "PASS" && g.moves.at(-2) === "PASS";

function valid(size: number, p: string) {
  return /^[A-HJ-T][1-9]\d?$/.test(p) && columns.indexOf(p[0]!) < size && Number(p.slice(1)) <= size;
}
export function adjacent(size: number, p: string) {
  const x = columns.indexOf(p[0]!),
    y = Number(p.slice(1));
  return [columns[x - 1] + String(y), columns[x + 1] + String(y), p[0]! + (y - 1), p[0]! + (y + 1)].filter((q) =>
    valid(size, q),
  );
}
export function group(size: number, stones: Stones, p: string) {
  const chain = new Set([p]),
    liberties = new Set<string>();
  if (!stones.has(p)) throw Error("Choose a stone.");
  for (const at of chain)
    for (const q of adjacent(size, at)) {
      if (!stones.has(q)) liberties.add(q);
      else if (stones.get(q) === stones.get(p)) chain.add(q);
    }
  return { chain, liberties };
}
function key(stones: Stones) {
  return [...stones]
    .map(([p, s]) => p + s[0])
    .sort()
    .join("");
}
export function play(g: Game, p: string): Game {
  if (ended(g) || g.moves.length >= 800) throw Error("This line is finished.");
  const next = new Map(current(g)),
    side = turn(g);
  if (p !== "PASS") {
    if (!valid(g.size, p) || next.has(p)) throw Error("Choose an empty intersection.");
    next.set(p, side);
    for (const q of adjacent(g.size, p))
      if (next.get(q) === other(side)) {
        const { chain, liberties } = group(g.size, next, q);
        if (!liberties.size) for (const stone of chain) next.delete(stone);
      }
    if (!group(g.size, next, p).liberties.size) throw Error("Suicide is not allowed.");
    const pos = key(next);
    if (g.rules === "simple" ? g.seen.at(-2) === pos : g.seen.includes(pos)) throw Error("Ko forbids that repetition.");
  }
  return { ...g, positions: [...g.positions, next], seen: [...g.seen, key(next)], moves: [...g.moves, p] };
}
export function at(g: Game, n: number): Game {
  return { ...g, positions: g.positions.slice(0, n + 1), seen: g.seen.slice(0, n + 1), moves: g.moves.slice(0, n) };
}

export function read(block: string): Game {
  const widget = readWidget(block);
  if (widget?.plugin !== "go" || widget.kind !== "board") throw Error("Expected go.board.");
  const fields = new Map<string, string>();
  for (const line of block.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = /^\s*(kind|title|size|black|white|mark|moves|komi|handicap|rules|turn)\s*:\s*(.+)$/i.exec(line);
    if (!row || fields.has(row[1]!.toLowerCase())) throw Error("Unknown or duplicate Go row.");
    fields.set(row[1]!.toLowerCase(), row[2]!.trim());
  }
  const list = (name: string) => fields.get(name)?.toUpperCase().split(/\s+/) ?? [];
  const size = Number(fields.get("size") ?? 9);
  const handicap = Number(fields.get("handicap") ?? 0);
  const komi = Number(fields.get("komi") ?? (handicap ? 0.5 : 7.5));
  const start = fields.get("turn")?.toLowerCase() ?? (handicap ? "white" : "black");
  const rules = fields.get("rules") ?? "positional";
  if (
    ![9, 13, 19].includes(size) ||
    !Number.isInteger(komi * 2) ||
    Math.abs(komi) > 50 ||
    (rules !== "simple" && rules !== "positional") ||
    (start !== "black" && start !== "white")
  )
    throw Error("Invalid size, komi, rules or turn.");
  if (
    !Number.isInteger(handicap) ||
    handicap < 0 ||
    handicap > 9 ||
    handicap === 1 ||
    (handicap && (start !== "white" || list("black").length !== handicap || list("white").length))
  )
    throw Error("Handicap requires 2–9 black setup stones and White to play.");
  const stones: Stones = new Map(),
    mark = list("mark");
  for (const side of ["black", "white"] as const)
    for (const p of list(side)) {
      if (!valid(size, p) || stones.has(p)) throw Error("Invalid or repeated setup point.");
      stones.set(p, side);
    }
  if (mark.length > 16 || new Set(mark).size !== mark.length || mark.some((p) => !valid(size, p)))
    throw Error("Invalid mark.");
  const checked = new Set<string>();
  for (const p of stones.keys())
    if (!checked.has(p)) {
      const { chain, liberties } = group(size, stones, p);
      if (!liberties.size) throw Error("Setup group without liberties.");
      for (const q of chain) checked.add(q);
    }
  let g: Game = { size, handicap, komi, start, rules, mark, positions: [stones], seen: [key(stones)], moves: [] };
  for (const p of list("moves")) {
    try {
      g = play(g, p);
    } catch (error) {
      throw Error("Move " + (g.moves.length + 1) + ". " + (error as Error).message);
    }
  }
  return g;
}
