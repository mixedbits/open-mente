import { createFigures } from "figurefactory";
import { chess } from "figurefactory-chess";
import type { Position } from "figurefactory-chess/rules";

/** A board as it is written in a text (an `interactive` block's rows), and as FigureFactory draws it. */

export const figures = createFigures({ kinds: [chess] });

/** The rows a chess figure has, which a writer may also write as `moves: e4 e5`. */
const ROWS = "position|moves|step|arrow|mark|view|squares|subtitle|caption";
const COLON = new RegExp(`^(${ROWS})\\s*:\\s*(.*)$`, "i");
/** Rows whose words are one value, and need quotes to be read as one. */
const ONE_VALUE = new Set(["position", "moves", "arrow", "mark", "squares", "subtitle", "caption"]);

function quoted(text: string): string {
  return `"${text.replaceAll('"', "'")}"`;
}

/** The figure's own script: the title the app reads becomes its title, and small slips of the writer's are read as meant. */
export function scriptOf(block: string): string {
  let title = "";
  const rows: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    const row = line.trim();
    if (row === "" || /^kind\s*:/i.test(row)) continue;
    const titled = /^title\s*:\s*(.*)$/i.exec(row);
    if (titled) {
      title = titled[1]!.trim().replace(/^"(.*)"$/, "$1");
      continue;
    }
    // A whole FigureScript figure put in the block: its first row says its title.
    const opened = /^chess(?:board)?(?:\s+"([^"]*)")?\s*$/i.exec(row);
    if (opened) {
      title ||= opened[1] ?? "";
      continue;
    }
    const [, name, value] = COLON.exec(row) ?? [];
    if (name === undefined) rows.push(row);
    else if (ONE_VALUE.has(name.toLowerCase()) && !value!.includes('"')) rows.push(`${name.toLowerCase()} ${quoted(value!)}`);
    else rows.push(`${name.toLowerCase()} ${value}`);
  }
  return [`chess ${quoted(title || "Chessboard")}`, ...rows].join("\n");
}

export interface Board {
  script: string;
  /** The position before the first step, and after each. */
  positions: Position[];
  /** The moves played, as people write them, and how many of them each step has played. */
  sans: string[];
  played: number[];
  view: "w" | "b";
  /** What its steps say. */
  captions: string[];
  /** What is wrong with it, for its writer to put right: a move that can't be played, a position that isn't one. */
  wrong: string[];
}

/** What the add-on reads of a figure. The versions are pinned to each other, so its shape is known. */
interface Read {
  game: { positions: Position[]; moves: { san: string }[] };
  steps: { caption: string; moves: [from: number, to: number] }[];
  view: "w" | "b";
}

/** The board a block asks for; when it can't be drawn at all, only what is wrong. */
export function readBoard(block: string): Board | { wrong: string[] } {
  const script = scriptOf(block);
  const result = figures.renderFigure(script);
  if (!result.ok) return { wrong: result.errors.map(plain) };
  const spec = figures.parseSpec(script).spec as { type?: string; data?: unknown } | undefined;
  if (spec?.type !== "added") return { wrong: ["it isn't a chessboard"] };
  const { game, steps, view } = spec.data as Read;
  const played = [0, ...steps.map(({ moves }) => moves[1])];
  return { script, positions: played.map((count) => game.positions[count]!), sans: game.moves.map(({ san }) => san), played, view, captions: steps.map(({ caption }) => caption), wrong: result.mustFix.map(plain) };
}

/** A note of the engine's without the name of the field it is about, which its writer never wrote. */
function plain(note: string): string {
  return note.replace(/^position\s*:?\s+/, "its position ").replace(/^(?:spec|moves|steps\[\d+\](?:\.\w+)?)\s*:?\s+/, "").replace(/; the board is drawn up to there$/, "");
}
