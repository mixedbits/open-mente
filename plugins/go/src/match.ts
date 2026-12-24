import { blockOf } from "./board.ts";
import { RANKS } from "./ranks.ts";
import { adjacent, at, columns, current, ended, other, play, read, turn, type Side, type Game } from "./rules.ts";

/** A game against KataGo as it is kept: what it began from, its moves, and how it ended. */

/** Area scoring: a side's stones and the empty points only it surrounds, with White's komi. `dead` stones are taken off first. */
export function score(g: Game, dead: readonly string[] = []): Record<Side, number> {
  if (!ended(g)) throw Error("Pass twice to count.");
  const stones = new Map(current(g));
  for (const p of dead) stones.delete(p);
  const counted = new Set<string>();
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
      // A region that touches both is nobody's.
      if (border.size === 1) total[[...border][0]!] += region.size;
    }
  return total;
}

export interface Help {
  /** Questions the tutor answered, and moves taken back. */
  asked: number;
  back: number;
}
/** How a game ended: by the count, with the stones taken off for it, or given up. */
export type End = { how: "count"; black: number; white: number; dead: string[] } | { how: "resigned" };
export interface Match {
  id: string;
  side: Side;
  rank: string;
  /** How many moves there were when it began: from a board in a lesson, its own. */
  from: number;
  help: Help;
  end?: End;
}
export interface Saved {
  setup: string;
  moves: string[];
  match: Match;
}

/** Who won, if anyone did. */
export function winner({ side, end }: Match): Side | "nobody" | undefined {
  if (!end) return undefined;
  if (end.how === "resigned") return other(side);
  return end.black === end.white ? "nobody" : end.black > end.white ? "black" : "white";
}

/** The game before the learner's last decision, and the answer to it; nothing when they made none. */
export function undo(g: Game, m: Pick<Match, "from" | "side">): Game | null {
  let n = g.moves.length - 1;
  if (n >= m.from && turn(at(g, n)) !== m.side) n--;
  return n < m.from ? null : at(g, n);
}

export function pack(g: Game, match: Match): Saved {
  return { setup: blockOf({ ...at(g, 0), mark: [] }), moves: [...g.moves], match };
}

/** The game from its start and its moves, by the rules: one that couldn't have been played throws. */
export function rebuild(data: unknown): Game {
  const { setup, moves } = (data ?? {}) as { setup?: unknown; moves?: unknown };
  if (typeof setup !== "string" || !Array.isArray(moves) || moves.length > 800) throw Error("Invalid save.");
  let g = read(setup);
  for (const p of moves) {
    if (typeof p !== "string" || p.length > 4) throw Error("Invalid move.");
    g = play(g, p);
  }
  return g;
}

const whole = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** A kept game, if it is one: whatever else was kept is nothing. */
export function unpack(data: unknown): { game: Game; match: Match } | undefined {
  try {
    const game = rebuild(data);
    const { id, side, rank, from, help, end } = (data as Saved).match;
    if (typeof id !== "string" || !/^go-[a-f0-9]{24}$/.test(id) || (side !== "black" && side !== "white") || !RANKS.includes(rank)) return undefined;
    if (!whole(from) || from > game.moves.length || !whole(help?.asked) || !whole(help?.back)) return undefined;
    const match: Match = { id, side, rank, from, help: { asked: help.asked, back: help.back } };
    if (end?.how === "resigned") match.end = { how: "resigned" };
    else if (end?.how === "count" && ended(game) && Number.isFinite(end.black) && Number.isFinite(end.white) && Array.isArray(end.dead)) match.end = { how: "count", black: end.black, white: end.white, dead: end.dead.filter((p) => current(game).has(p)) };
    return { game, match };
  } catch {
    return undefined;
  }
}

/** What a list says of a kept game, read without playing it out: there may be hundreds. */
export interface Glance {
  match: Match;
  size: number;
  handicap: number;
  moves: string[];
  saved: Saved;
}
export function glance(data: unknown): Glance | undefined {
  const { setup, moves, match } = (data ?? {}) as Partial<Saved>;
  if (typeof setup !== "string" || !Array.isArray(moves) || typeof match?.id !== "string" || (match.side !== "black" && match.side !== "white") || !RANKS.includes(match.rank) || !whole(match.help?.asked) || !whole(match.help?.back)) return undefined;
  const row = (name: string): number => Number(new RegExp(`^${name}: (\\d+)`, "m").exec(setup)?.[1] ?? 0);
  return { match, size: row("size") || 9, handicap: row("handicap"), moves, saved: { setup, moves, match } };
}

/** The points that stones given as a head start stand on, by custom: the corners first. */
export function headStart(size: number, count: number): string[] {
  const [near, far, mid] = ({ 9: [3, 7, 5], 13: [4, 10, 7], 19: [4, 16, 10] } as Record<number, [number, number, number]>)[size]!;
  const at = (x: number, y: number) => columns[x - 1]! + y;
  const corners = [at(far, far), at(near, near), at(far, near), at(near, far)];
  const [west, east, south, north, centre] = [at(near, mid), at(far, mid), at(mid, near), at(mid, far), at(mid, mid)];
  const sides = count >= 8 ? [west, east, south, north] : count >= 6 ? [west, east] : [];
  return [...corners.slice(0, count), ...sides, ...(count >= 5 && count % 2 ? [centre] : [])].slice(0, count);
}
/** How many a board has room for. */
export const mostHeadStart = (size: number): number => (size === 9 ? 5 : 9);
