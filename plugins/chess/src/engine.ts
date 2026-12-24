import { type ChildProcessByStdio, spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Position, writeFen } from "figurefactory-chess/rules";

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

/**
 * The engine's answer to each position, or nothing for one it had no time for. With no engine for this computer, or one
 * that fails, there is nothing for any.
 */
async function ask({ options = [], positions, go }: Asked, time: number): Promise<({ line: Line | undefined; move: string } | undefined)[]> {
  const found: ({ line: Line | undefined; move: string } | undefined)[] = positions.map(() => undefined);
  const here = files();
  if (!here || positions.length === 0 || time <= 0) return found;
  let engine: ChildProcessByStdio<Writable, Readable, null>;
  try {
    // In its own folder: it looks for its book from where it is started, and reads an address only up to a space.
    engine = spawn(here.program, [], { cwd: dirname(here.program), env: {}, stdio: ["pipe", "pipe", "ignore"] });
  } catch {
    // A damaged program: the rules still have their answer.
    return found;
  }
  return new Promise((resolve) => {
    let at = 0;
    let text = "";
    let last: Line | undefined;
    const done = (): void => {
      clearTimeout(timer);
      engine.kill("SIGKILL");
      resolve(found);
    };
    const timer = setTimeout(done, time);
    const say = (...lines: string[]): void => void engine.stdin.write(`${lines.join("\n")}\n`);
    const next = (): void => {
      if (at >= positions.length) return done();
      last = undefined;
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
          found[at++] = { line: last, move: line.split(/\s+/)[1] ?? "" };
          next();
        } else last = readLine(line) ?? last;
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

/** How long it thinks over a move, in milliseconds. A weak one looks less far and is only made to wait. */
const MOVE_TIME = 600;

/** The engine's move in a game, played at about a rating, as from and to; nothing when it had no answer. */
export async function moveAt(elo: number, start: string, moves: readonly string[], time: number, moveTime: number = MOVE_TIME): Promise<string | undefined> {
  // Its openings are its author's. The book is turned on first: it is only opened when it is told where, and is wanted by then.
  const options = ["setoption name OwnBook value true", "setoption name BookPath value ../book.bin", "setoption name UCI_LimitStrength value true", `setoption name UCI_Elo value ${elo}`];
  // With the moves before it, so that it knows what was repeated.
  const [found] = await ask({ options, positions: [`fen ${start}${moves.length ? ` moves ${moves.join(" ")}` : ""}`], go: `go movetime ${moveTime}` }, time);
  return found?.move;
}

function readLine(line: string): Line | undefined {
  if (/\b(?:lower|upper)bound\b/.test(line)) return undefined;
  const [, kind, score, moves] = /^info .*\bscore (cp|mate) (-?\d+).* pv ((?:[a-h][1-8][a-h][1-8][qrbn]? ?)+)/.exec(line) ?? [];
  if (moves === undefined) return undefined;
  return { moves: moves.trim().split(" "), score: kind === "mate" ? { mate: Number(score) } : { cp: Number(score) } };
}
