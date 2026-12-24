import { readFileSync } from "node:fs";
import type { PluginRequest } from "@openmente/plugin-sdk";
import { check } from "./check.ts";
import { checkGains } from "./gains.ts";
import { MOST_TIME } from "./engine.ts";
import { facts } from "./facts.ts";
import { figures, readBoard } from "./figure.ts";
import { reply } from "./game.ts";
import { written } from "./check.ts";
import { gradeMove, pose, readPuzzles, type Wanted } from "./puzzles.ts";

/** What the app asks this plugin: what its `plugin.json` says it does. */
export type Request = Asked<"facts", "text"> | Asked<"check", "text"> | Asked<"read", "text"> | Asked<"still", "description"> | Asked<"ask", "data"> | Asked<"exercises", keyof Wanted> | Asked<"grade", "description" | "answer">;
type Asked<Method extends PluginRequest["method"], What extends string> = Pick<Extract<PluginRequest, { method: Method }>, "method" | (What & keyof Extract<PluginRequest, { method: Method }>)>;

/** The width a still picture is drawn for. */
const STILL_WIDTH = 480;
const MOST_WORDS = 1900;

/** Beside the program, as the build puts it; in the source, beside `src`. */
const PUZZLES = ["puzzles.csv", "../puzzles.csv"].map((name) => new URL(name, import.meta.url));
function puzzleFile(): string {
  try {
    return readFileSync(PUZZLES[0]!, "utf8");
  } catch {
    return readFileSync(PUZZLES[1]!, "utf8");
  }
}

/** `until`: when the answer is wanted, by this program's own clock. */
export async function answer(request: Request, until: number = performance.now() + MOST_TIME): Promise<unknown> {
  switch (request.method) {
    case "facts": return facts(request.text, until);
    case "check": return checkGains(request.text, check(request.text), until);
    // The block itself is the description: it is all the page needs too, and is read again there.
    case "read": return "script" in readBoard(request.text) ? { block: request.text } : null;
    case "ask": return reply(request.data, until);
    case "exercises": return pose(readPuzzles(puzzleFile()), request);
    case "grade": return gradeMove(request.description, request.answer);
    case "still": return still(String((request.description as { block?: unknown }).block));
  }
}

/** The board after its last step, and in words what it shows and what was played to get there. */
export function still(block: string): { svg: string; words: string } | null {
  const board = readBoard(block);
  if (!("script" in board)) return null;
  const steps = board.played.length - 1;
  // One picture of several steps shows the last: with its words, or it would seem to be about the title.
  const said = board.captions.at(-1)?.replaceAll('"', "'") ?? "";
  const script = said && !/^caption\b/m.test(board.script) ? `${board.script}\ncaption "${said}"` : board.script;
  const drawn = figures.renderFigure(script, { maxWidth: STILL_WIDTH, id: "chess", ...(steps > 0 ? { step: steps } : {}) });
  if (!drawn.ok) return null;
  const label = /aria-label="([^"]*)"/.exec(drawn.svg)?.[1] ?? "A chessboard.";
  const shown = label.replace(/&(quot|apos|#39|lt|gt|amp);/g, (_, name: string) => ({ quot: '"', apos: "'", "#39": "'", lt: "<", gt: ">", amp: "&" })[name]!);
  const first = board.positions[0]!;
  const told = board.captions.length > 1 ? ` Its steps: ${board.captions.join(" ")}` : "";
  const moves = board.sans.length ? ` Moves: ${written(first.fullmove, first.turn, board.sans)}.` : "";
  return { svg: drawn.svg, words: (shown + moves + told).slice(0, MOST_WORDS) };
}
