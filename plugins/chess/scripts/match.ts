/** Players that play each other many times over, to measure by: `levels.ts` and `help.ts` do. Each keeps an engine of its own on. */
import { spawn } from "node:child_process";
import { legalMoves, play, type Position, uciOf, writeFen } from "figurefactory-chess/rules";
import { readSeen } from "../src/engine.ts";
import { inEnding, lookFor } from "../src/levels.ts";
import { startPosition } from "../src/lines.ts";
import { choose, scoreIn, type Seen, type Skill } from "../src/pick.ts";
import { type End, endOf } from "../src/played.ts";

const START = writeFen(startPosition());
/** A game longer than this, in half-moves, is a draw. */
const LONGEST = 240;
/** Moves by chance that a game starts with, so that no two are the same. */
const OPENING = 4;

export class Engine {
  readonly #engine = spawn(`engine/${process.platform}-${process.arch}/arasan`, [], { env: {}, stdio: ["pipe", "pipe", "ignore"] });
  #hear: ((line: string) => void) | undefined;
  constructor() {
    let text = "";
    this.#engine.stdout.setEncoding("utf8").on("data", (more: string) => {
      text += more;
      const lines = text.split("\n");
      text = lines.pop()!;
      for (const line of lines) this.#hear?.(line);
    });
  }
  #ask(said: string, until: string): Promise<string[]> {
    return new Promise((resolve) => {
      const lines: string[] = [];
      this.#hear = (line) => {
        lines.push(line);
        if (line.startsWith(until)) resolve(lines);
      };
      this.#engine.stdin.write(`${said}\n`);
    });
  }
  async ready(...options: string[]): Promise<this> {
    await this.#ask("uci", "uciok");
    const all = ["NNUE file value ../arasan.nnue", "OwnBook value false", "Hash value 16", "Threads value 1", ...options];
    await this.#ask([...all.map((option) => `setoption name ${option}`), "isready"].join("\n"), "readyok");
    return this;
  }
  async look(moves: readonly string[], go: string): Promise<{ seen: Seen; best: string }> {
    const lines = await this.#ask(`position fen ${START}${moves.length ? ` moves ${moves.join(" ")}` : ""}\n${go}`, "bestmove");
    const seen = new Map<number, { move: string; score: number }[]>();
    for (const line of lines) readSeen(line, seen);
    return { seen, best: lines.at(-1)!.split(" ")[1]! };
  }
  stop(): void {
    this.#engine.kill();
  }
}

export interface Player {
  move(moves: readonly string[], position: Position): Promise<string>;
  stop(): void;
}

const anyMove = (position: Position): string => {
  const legal = legalMoves(position);
  return uciOf(legal[Math.floor(Math.random() * legal.length)]!);
};

/** One of ours, as `src/levels.ts` has them. */
export async function ours(skill: Skill): Promise<Player> {
  const engine = await new Engine().ready(`MultiPV value ${lookFor(skill).lines}`);
  return {
    move: async (moves, position) => {
      const now = inEnding(skill, position);
      const seen = skill.careless >= 1 ? new Map() : (await engine.look(moves, `go depth ${lookFor(now).depth}`)).seen;
      return choose(seen, legalMoves(position).map(uciOf), now, async (move) => scoreIn((await engine.look(moves, `go depth 6 searchmoves ${move}`)).seen));
    },
    stop: () => engine.stop(),
  };
}

/** The engine's own way of playing at a rating, which is what the ratings mean. Its scale starts at 1000; under it some moves are any at all. */
export async function itself(elo: number): Promise<Player> {
  const engine = await new Engine().ready("UCI_LimitStrength value true", `UCI_Elo value ${Math.max(1000, elo)}`);
  const careless = Math.max(0, Math.min(1, elo >= 900 ? (0.35 * (1000 - elo)) / 100 : elo >= 800 ? 0.35 + (0.3 * (900 - elo)) / 100 : 0.65 + (0.35 * (800 - elo)) / 200));
  return {
    // Time enough to look as far as it does at that rating.
    move: async (moves, position) => (Math.random() < careless ? anyMove(position) : (await engine.look(moves, `go movetime ${elo >= 1900 ? 100 : 10}`)).best),
    stop: () => engine.stop(),
  };
}

/** What a player's moves gave away, by a deeper look than theirs: on average in pawns, and how many of 100 gave away a piece for nothing, plain to see. */
export interface Judged {
  loss: number;
  given: number;
}

/** The first against the second: its share of the points, and how the first `judged` games were played. */
export async function match(first: () => Promise<Player>, second: () => Promise<Player>, games: number, { judged = 0, atOnce = 8 }: { judged?: number; atOnce?: number } = {}): Promise<{ share: number; points: number; by: [Judged, Judged] }> {
  const jobs = Array.from({ length: games }, (_, k) => k);
  let won = 0;
  const tally = [0, 1].map(() => ({ moves: 0, loss: 0, given: 0 }));
  const openings: string[][] = [];
  const isJudging = judged > 0;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    const players = await Promise.all([first(), second()]);
    const judge = isJudging ? await new Engine().ready() : undefined;
    /** How a position stands for the side to move, far and near, in the engine's numbers. */
    const stands = async (moves: readonly string[], end: End | undefined): Promise<{ far: number; near: number }> => {
      if (end) return end.won === undefined ? { far: 0, near: 0 } : { far: -4000, near: -4000 };
      const { seen } = await judge!.look(moves, "go depth 11");
      const within = (score: number): number => Math.max(-4000, Math.min(4000, score));
      const far = within(seen.get(Math.max(...seen.keys()))![0]!.score);
      return { far, near: seen.has(3) ? within(seen.get(3)![0]!.score) : far };
    };
    for (let k = jobs.shift(); k !== undefined; k = jobs.shift()) {
      const moves: string[] = [];
      const positions = [startPosition()];
      const make = (move: string): void => {
        const made = play(positions.at(-1)!, move);
        if (!made.ok) throw new Error(`${move} in ${writeFen(positions.at(-1)!)}`);
        moves.push(made.uci);
        positions.push(made.position);
      };
      // Each opening twice, with the sides changed.
      openings[k >> 1] ??= [];
      for (let ply = 0; ply < OPENING; ply++) make((openings[k >> 1]![ply] ??= anyMove(positions.at(-1)!)));
      const white = k % 2;
      let end = endOf(positions);
      let before = k < judged ? await stands(moves, end) : undefined;
      while (!end && moves.length < LONGEST) {
        const position = positions.at(-1)!;
        const who = position.turn === "w" ? white : 1 - white;
        make(await players[who]!.move(moves, position));
        end = endOf(positions);
        if (!before) continue;
        const now = await stands(moves, end);
        const mine = tally[who]!;
        mine.moves++;
        mine.loss += Math.max(0, before.far + now.far);
        if (before.far + now.far >= 900 && before.near + now.near >= 900) mine.given++;
        before = now;
      }
      won += end?.won === undefined ? 0.5 : (end.won === "w" ? white : 1 - white) === 0 ? 1 : 0;
    }
    for (const player of players) player.stop();
    judge?.stop();
  }));
  const share = won / games;
  const inside = Math.min(1 - 0.5 / games, Math.max(0.5 / games, share));
  const by = tally.map(({ moves, loss, given }) => ({ loss: loss / Math.max(1, moves) / 400, given: (100 * given) / Math.max(1, moves) })) as [Judged, Judged];
  return { share, points: Math.round(-400 * Math.log10(1 / inside - 1)), by };
}
