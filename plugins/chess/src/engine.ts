import { type ChildProcessByStdio, spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Position, writeFen } from "figurefactory-chess/rules";
import type { Seen } from "./pick.ts";

/** The chess engine: a program of its own (`engine/README.md`), asked over UCI for the best way on from a position. */

/** How deep it looks: enough to see a pawn taken back, in a quarter of a second or so for most positions. */
const DEPTH = 12;
/** The app waits two seconds for a plugin, its start among them: the engine is stopped before, with what was found by then. */
export const MOST_TIME = 1700;

/** Beside this program as built, or in the plugin's folder when it is run from its source. */
const PLACES = [join(import.meta.dirname, "engine"), join(import.meta.dirname, "..", "engine")];

function files(): { program: string; network: string } | undefined {
  for (const place of PLACES) {
    const found = { program: join(place, `${process.platform}-${process.arch}`, "arasan"), network: join(place, "arasan.nnue") };
    if (existsSync(found.program) && existsSync(found.network)) return found;
  }
  return undefined;
}

export const hasEngine = (): boolean => files() !== undefined;

export interface Line {
  /** Its moves from square to square, as engines write them. */
  moves: string[];
  /** For the side to move: the engine's own number, which is not pawns, or the moves to a mate (below 0: against it). */
  score: { cp: number } | { mate: number };
}

/** What is asked of the engine: options beside the usual, each position as UCI writes it, and how long to look at each. */
interface Asked {
  options?: readonly string[];
  positions: readonly string[];
  go: string;
}

interface Answer {
  line: Line | undefined;
  /** Its best moves at every depth on its way down. */
  seen: Seen;
}

/**
 * The engine's answer to each position, or nothing for one it had no time for. With no engine for this computer, or one
 * that fails, there is nothing for any.
 */
async function ask({ options = [], positions, go }: Asked, time: number): Promise<(Answer | undefined)[]> {
  const found: (Answer | undefined)[] = positions.map(() => undefined);
  const here = files();
  if (!here || positions.length === 0 || time <= 0) return found;
  let engine: ChildProcessByStdio<Writable, Readable, null>;
  try {
    engine = spawn(here.program, [], { env: {}, stdio: ["pipe", "pipe", "ignore"] });
  } catch {
    // A damaged program: the rules still have their answer.
    return found;
  }
  return new Promise((resolve) => {
    let at = 0;
    let text = "";
    let last: Line | undefined;
    let seen = new Map<number, { move: string; score: number }[]>();
    const done = (): void => {
      clearTimeout(timer);
      engine.kill("SIGKILL");
      resolve(found);
    };
    const timer = setTimeout(() => {
      // What it saw until now is worth having, though it isn't an answer.
      if (at < positions.length) found[at] = { line: undefined, seen };
      done();
    }, time);
    const say = (...lines: string[]): void => void engine.stdin.write(`${lines.join("\n")}\n`);
    const next = (): void => {
      if (at >= positions.length) return done();
      last = undefined;
      seen = new Map();
      say(`position ${positions[at]!}`, go);
    };
    engine.on("error", done);
    engine.on("close", done);
    engine.stdin.on("error", done);
    engine.stdout.setEncoding("utf8").on("data", (more: string) => {
      text += more;
      const lines = text.split("\n");
      text = lines.pop()!;
      for (const line of lines) {
        if (line.startsWith("uciok")) {
          // From its own folder: it reads an address only up to a space.
          say("setoption name NNUE file value ../arasan.nnue", "setoption name OwnBook value false", "setoption name Hash value 16", "setoption name Threads value 1", ...options, "isready");
        } else if (line.startsWith("readyok")) next();
        else if (line.startsWith("bestmove")) {
          found[at++] = { line: last, seen };
          next();
        } else {
          last = readLine(line) ?? last;
          readSeen(line, seen);
        }
      }
    });
    say("uci");
  });
}

/** The best line from each position, or nothing for one there was no time for: what the engine adds is never needed. */
export async function bestLines(positions: readonly Position[], time: number): Promise<(Line | undefined)[]> {
  const found = await ask({ positions: positions.map((position) => `fen ${writeFen(position)}`), go: `go depth ${DEPTH}` }, time);
  return found.map((each) => each?.line);
}

/** The longest it looks at a move in a game, in milliseconds. */
const MOVE_TIME = 1200;

/** The best moves from where a game stands, at every depth down to `depth`, or how `only` one looks; nothing when it had no answer. */
export async function lookAt(start: string, moves: readonly string[], { depth, lines, only }: { depth: number; lines: number; only?: string }, time: number): Promise<Seen | undefined> {
  // With the moves before it, so that it knows what was repeated.
  const [found] = await ask({ options: [`setoption name MultiPV value ${lines}`], positions: [`fen ${start}${moves.length ? ` moves ${moves.join(" ")}` : ""}`], go: `go depth ${depth}${only ? ` searchmoves ${only}` : ""}` }, Math.min(time, MOVE_TIME));
  return found && found.seen.size > 0 ? found.seen : undefined;
}

/** A mate as a number among the others: better than anything else, and each move sooner by more than a pawn, or one would do as well as another. */
const MATE = { now: 60_000, later: 500, most: 50 };

/** Puts what a line of the engine's says of one of its best moves where it belongs. */
export function readSeen(line: string, seen: Map<number, { move: string; score: number }[]>): void {
  const [, rank, depth, kind, score, move] = /^info multipv (\d+) depth (\d+) .*\bscore (cp|mate) (-?\d+).* pv ([a-h][1-8][a-h][1-8][qrbn]?)/.exec(line) ?? [];
  if (move === undefined || /\b(?:lower|upper)bound\b/.test(line)) return;
  // A depth begun again is another look at it.
  if (rank === "1" || !seen.has(Number(depth))) seen.set(Number(depth), []);
  const number = Number(score);
  seen.get(Number(depth))!.push({ move, score: kind === "mate" ? Math.sign(number) * (MATE.now - MATE.later * Math.min(MATE.most, Math.abs(number))) : number });
}

function readLine(line: string): Line | undefined {
  if (/\b(?:lower|upper)bound\b/.test(line)) return undefined;
  const [, kind, score, moves] = /^info .*\bscore (cp|mate) (-?\d+).* pv ((?:[a-h][1-8][a-h][1-8][qrbn]? ?)+)/.exec(line) ?? [];
  if (moves === undefined) return undefined;
  return { moves: moves.trim().split(" "), score: kind === "mate" ? { mate: Number(score) } : { cp: Number(score) } };
}
