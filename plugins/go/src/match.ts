import { adjacent, at, columns, current, ended, play, read, turn, type Side, type Game } from "./rules.ts";
import { blockOf } from "./board.ts";

// Area scoring after all disputes have been played out. Empty regions touching both sides are neutral.
export function score(g: Game) {
  if (!ended(g)) throw Error("Pass twice to count.");
  const stones = current(g),
    counted = new Set<string>();
  const total = { black: 0, white: g.komi };
  for (const side of stones.values()) total[side]++;
  for (const file of columns.slice(0, g.size))
    for (let rank = 1; rank <= g.size; rank++) {
      const p = file + rank;
      if (stones.has(p) || counted.has(p)) continue;
      const region = new Set([p]),
        border = new Set<Side>();
      for (const q of region) {
        counted.add(q);
        for (const r of adjacent(g.size, q)) {
          const side = stones.get(r);
          if (side) border.add(side);
          else region.add(r);
        }
      }
      if (border.size === 1) total[[...border][0]!] += region.size;
    }
  return total;
}
export interface Match {
  id: string;
  side: Side;
  level: number;
  from: number;
  resigned: boolean;
  helped: boolean;
}
export function outcome(g: Game, m: Match | null) {
  if (m?.resigned) return m.side + " resigned.";
  if (!ended(g)) return "";
  const { black, white } = score(g);
  return (
    "Area · Black " +
    black +
    " · White " +
    white +
    " · " +
    (black === white ? "Draw" : (black > white ? "Black" : "White") + " wins by " + Math.abs(black - white))
  );
}
export function undo(g: Game, m: Match) {
  let n = g.moves.length - 1;
  if (n >= m.from && turn(at(g, n)) !== m.side) n--;
  return n < m.from ? null : at(g, n);
}
export function pack(g: Game) {
  return { setup: blockOf(at(g, 0)), moves: g.moves };
}
export function unpack(data: unknown) {
  const saved = data as ReturnType<typeof pack>;
  if (typeof saved?.setup !== "string" || !Array.isArray(saved.moves) || saved.moves.length > 800)
    throw Error("Invalid save.");
  let g = read(saved.setup);
  for (const p of saved.moves) {
    if (typeof p !== "string" || p.length > 4) throw Error("Invalid move.");
    g = play(g, p);
  }
  return g;
}
export function matchOf(data: unknown, g: Game): Match | null {
  const m = data as Match;
  if (
    !m ||
    typeof m.id !== "string" ||
    !/^go-[a-f0-9]{24}$/.test(m.id) ||
    !["black", "white"].includes(m.side) ||
    !Number.isInteger(m.from) ||
    m.from < 0 ||
    m.from > g.moves.length ||
    ![8, 24, 64].includes(m.level) ||
    typeof m.resigned !== "boolean" ||
    typeof m.helped !== "boolean"
  )
    return null;
  return { id: m.id, side: m.side, level: m.level, from: m.from, resigned: m.resigned, helped: m.helped };
}
