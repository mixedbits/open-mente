import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { binary, root } from "./engine.ts";
import { RANKS } from "./ranks.ts";
import { at, current, ended, other, play, type Game, type Side } from "./rules.ts";

/**
 * KataGo as an opponent and at the end of a game, by its own way of playing (GTP). It is told the game and a rank, and what it
 * answers is played: how a person of that rank plays is its own, from a network that learned it from people's games.
 */

/** The app waits six seconds for a move (`packages/gateway/src/plugins/host.ts`), the start of this program among them. */
export const MOST_TIME = 5500;

const HUMAN = [join(root, "human.bin"), join(root, "fetched", "human.bin")].find(existsSync);
export const hasOpponent = existsSync(binary) && HUMAN !== undefined;

const RULES = (g: Game) => JSON.stringify({ ko: g.rules.toUpperCase(), scoring: "AREA", tax: "NONE", suicide: false, hasButton: false, whiteHandicapBonus: "0", friendlyPassOk: false });
const letter = (side: Side) => (side === "black" ? "B" : "W");

/** The game as GTP has it: its stones at the start, and every move after them. */
export function told(g: Game): string[] {
  const first = g.positions[0]!;
  const setup = [...first].map(([p, side]) => `${letter(side)} ${p}`).join(" ");
  const sideAt = (n: number) => letter(n % 2 ? other(g.start) : g.start);
  return [`boardsize ${g.size}`, `kata-set-rules ${RULES(g)}`, `komi ${g.komi}`, ...(setup ? [`set_position ${setup}`] : []), ...g.moves.map((p, n) => `play ${sideAt(n)} ${p}`)];
}

/** The answer to the last of `commands`, or nothing when any was refused, or there was no time. */
async function ask(commands: string[], config: string, options: string[], until: number): Promise<string | undefined> {
  const timeout = Math.floor(until - performance.now());
  if (timeout < 100) return undefined;
  return new Promise((resolve) => {
    const child = execFile(binary, ["gtp", "-config", config, "-model", "network.bin.gz", ...options], { cwd: root, env: {}, timeout, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 }, (error, stdout) => {
      const answers = stdout.split(/\n\s*\n/).map((each) => each.trim()).filter(Boolean);
      const isWhole = !error && answers.length === commands.length + 1 && answers.every((each) => each.startsWith("="));
      resolve(isWhole ? answers.at(-2)!.slice(1).trim() : undefined);
    });
    child.stdin?.on("error", () => {}).end(`${[...commands, "quit"].join("\n")}\n`);
  });
}

/** The move KataGo makes as a person of a rank would, checked by the rules here; nothing when it had none. */
export async function moveAt(g: Game, rank: string, until = MOST_TIME): Promise<string | undefined> {
  if (!hasOpponent || !RANKS.includes(rank) || ended(g)) return undefined;
  const side = g.moves.length % 2 ? other(g.start) : g.start;
  // The board's size first: set up for another, it would begin again.
  const options = ["-human-model", HUMAN!, "-override-config", `humanSLProfile=rank_${rank},defaultBoardSize=${g.size}`];
  const move = (await ask([...told(g), `genmove ${letter(side)}`], "play.cfg", options, until))?.toUpperCase();
  if (!move) return undefined;
  try {
    play(g, move);
    return move;
  } catch {
    return undefined;
  }
}

/** The stones that can't be saved once both have passed, as KataGo judges it; nothing when it couldn't. */
export async function deadIn(g: Game, until = MOST_TIME): Promise<string[] | undefined> {
  if (!existsSync(binary) || !ended(g)) return undefined;
  // Before the two passes: after them it takes every stone there is for agreed on.
  const said = await ask([...told(at(g, g.moves.length - 2)), "final_status_list dead"], "count.cfg", ["-override-config", `defaultBoardSize=${g.size}`], until);
  const stones = current(g);
  // Every stone alive is an answer too, and an empty one.
  return said?.toUpperCase().split(/\s+/).filter((p) => stones.has(p));
}

