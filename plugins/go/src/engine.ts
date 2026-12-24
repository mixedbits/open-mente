import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { positionBlock } from "./board.ts";
import { current, ended, group, other, play, turn, type Game } from "./rules.ts";

export const root = join(import.meta.dirname, import.meta.dirname.endsWith("/src") ? "../engine" : "engine");
export const binary = join(root, process.platform + "-" + process.arch, "katago");
export const installed = existsSync(binary);
export function query(g: Game, visits: number) {
  const letter = (s: string) => (s === "black" ? "B" : "W");
  return {
    id: "go",
    initialPlayer: letter(g.start),
    initialStones: [...g.positions[0]!].map(([p, s]) => [letter(s), p]),
    moves: g.moves.map((p, i) => [letter(i % 2 ? other(g.start) : g.start), p]),
    rules: { ko: g.rules.toUpperCase(), scoring: "AREA", suicide: false, tax: "NONE", whiteHandicapBonus: "0" },
    komi: g.komi,
    boardXSize: g.size,
    boardYSize: g.size,
    maxVisits: Math.max(1, Math.min(64, visits)),
  };
}
export type Candidate = { move: string; line: string; lead: number; visits: number };
export function candidates(g: Game, text: string) {
  const result: Candidate[] = [];
  const reply = JSON.parse(text);
  if (
    reply.id !== "go" ||
    reply.error ||
    reply.warning ||
    reply.isDuringSearch !== false ||
    reply.turnNumber !== g.moves.length
  )
    return result;
  for (const item of reply.moveInfos.slice(0, 8)) {
    if (!Number.isFinite(item.scoreLead) || !Number.isInteger(item.visits) || item.visits < 1) continue;
    const pv: string[] = item.pv.slice(0, 6).map((p: string) => p.toUpperCase());
    if (pv[0] !== item.move.toUpperCase()) continue;
    let pos = g;
    try {
      for (const p of pv) {
        if (ended(pos)) break;
        pos = play(pos, p);
      }
    } catch {
      continue;
    }
    result.push({
      move: pv[0]!,
      line: pos.moves.slice(g.moves.length).join(" "),
      lead: Math.round(item.scoreLead * 10) / 10,
      visits: item.visits,
    });
  }
  return result;
}
export async function analyse(g: Game, visits = 48, until = 1650): Promise<Candidate[]> {
  const timeout = Math.floor(until - performance.now());
  if (!installed || ended(g) || timeout < 50) return [];
  return new Promise((resolve) => {
    const child = execFile(
      binary,
      ["analysis", "-config", "analysis.cfg", "-model", "network.bin.gz"],
      { cwd: root, env: {}, timeout, killSignal: "SIGKILL", maxBuffer: 512 * 1024 },
      (error, stdout) => {
        try {
          resolve(error ? [] : candidates(g, stdout));
        } catch {
          resolve([]);
        }
      },
    );
    child.stdin?.on("error", () => {}).end(JSON.stringify(query(g, visits)) + "\n");
  });
}
/** The app leaves facts out that are longer than 2,000 characters. */
const MOST_FACTS = 1900;
export async function facts(g: Game) {
  const stones = current(g),
    seen = new Set<string>(),
    groups: string[] = [];
  for (const [p, side] of stones) {
    if (seen.has(p)) continue;
    const { chain, liberties } = group(g.size, stones, p);
    for (const q of chain) seen.add(q);
    if (liberties.size <= 2) groups.push(side + " " + p + " liberties " + [...liberties].join(" "));
  }
  const lines = await analyse(g);
  const known = {
    size: g.size,
    turn: turn(g),
    rules: g.rules,
    komi: g.komi,
    handicap: g.handicap,
    finished: ended(g),
    lastMoves: g.moves.slice(-10),
    groups: groups.slice(0, 10),
    ...(lines.length ? { estimatesForSideToMove: lines.slice(0, 3) } : {}),
  };
  // Which stones stand where, so that nobody has to play a whole game through in their head to know.
  const told = { position: positionBlock(g).replaceAll("\n", "|"), ...known };
  return JSON.stringify(told).length <= MOST_FACTS ? told : known;
}
