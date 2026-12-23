/**
 * How much help is worth: `node scripts/help.ts <rating> <share> [games]`. The engine at a rating plays its equal, but a
 * share of its moves are the ones a tutor would point to: the engine's best at a fair depth. What it then scores is how
 * many points the help is worth. `src/rating.ts` goes by it.
 */
import { spawn } from "node:child_process";
import { legalMoves, play, type Position, uciOf, writeFen } from "figurefactory-chess/rules";
import { LEAST_ELO } from "../src/engine.ts";
import { careless } from "../src/game.ts";
import { startPosition } from "../src/lines.ts";
import { endOf } from "../src/played.ts";

const [rating, share, games = 120] = process.argv.slice(2).map(Number) as [number, number, number?];
const AT_ONCE = 8;
/** As deep as the tutor is told of (`src/engine.ts`). */
const TOLD = "go depth 12";
const start = writeFen(startPosition());

const anyMove = (position: Position): string => {
  const legal = legalMoves(position);
  return uciOf(legal[Math.floor(Math.random() * legal.length)]!);
};

/** An engine that stays on for many games. */
class Player {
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
  #ask(said: string, until: string): Promise<string> {
    return new Promise((resolve) => {
      this.#hear = (line) => line.startsWith(until) && resolve(line);
      this.#engine.stdin.write(`${said}\n`);
    });
  }
  async ready(elo?: number): Promise<this> {
    await this.#ask("uci", "uciok");
    const options = ["NNUE file value ../arasan.nnue", "OwnBook value false", "Hash value 16", "Threads value 1", ...(elo ? ["UCI_LimitStrength value true", `UCI_Elo value ${Math.max(LEAST_ELO, elo)}`] : [])];
    await this.#ask([...options.map((option) => `setoption name ${option}`), "isready"].join("\n"), "readyok");
    return this;
  }
  async move(moves: readonly string[], go: string): Promise<string> {
    return (await this.#ask(`position fen ${start}${moves.length ? ` moves ${moves.join(" ")}` : ""}\n${go}`, "bestmove")).split(" ")[1]!;
  }
  stop(): void {
    this.#engine.kill();
  }
}

const jobs = Array.from({ length: games }, (_, k) => (k % 2 === 0 ? "w" : "b"));
let won = 0;
let played = 0;
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  const [self, tutor] = await Promise.all([new Player().ready(rating), new Player().ready()]);
  for (let side = jobs.pop(); side; side = jobs.pop()) {
    const positions = [startPosition()];
    const moves: string[] = [];
    let end = endOf(positions);
    while (!end && moves.length < 240) {
      const position = positions.at(-1)!;
      const isHelped = position.turn === side && moves.length > 3 && Math.random() < share;
      const next = moves.length < 4 || (!isHelped && Math.random() < careless(rating)) ? anyMove(position) : await (isHelped ? tutor.move(moves, TOLD) : self.move(moves, "go movetime 10"));
      const made = play(position, next);
      if (!made.ok) throw new Error(`${next} in ${writeFen(position)}`);
      moves.push(made.uci);
      positions.push(made.position);
      end = endOf(positions);
    }
    const score = end?.won === undefined ? 0.5 : end.won === side ? 1 : 0;
    won += score;
    played++;
  }
  self.stop();
  tutor.stop();
}));
const part = Math.min(1 - 0.5 / played, Math.max(0.5 / played, won / played));
console.log(`${rating} with help in ${Math.round(100 * share)}% of its moves: ${(100 * won / played).toFixed(0)}% of ${played} games against its equal, worth about ${Math.round(-400 * Math.log10(1 / part - 1))} points`);
