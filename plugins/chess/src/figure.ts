import { createFigures } from "figurefactory";
import { chess } from "figurefactory-chess";
import { type Move, play, type Position } from "figurefactory-chess/rules";

/** A board as it is written in a text (an `interactive` block's rows), and as FigureFactory draws it. */

export const figures = createFigures({ kinds: [chess] });

/** The rows a chess figure has, which a writer may also write as `moves: e4 e5`. */
const ROWS = "position|moves|step|arrow|mark|view|squares|subtitle|caption";
const COLON = new RegExp(`^(${ROWS})\\s*:\\s*(.*)$`, "i");
/** Rows whose words are one value, and need quotes to be read as one. */
const ONE_VALUE = new Set(["position", "moves", "arrow", "mark", "squares", "subtitle", "caption"]);

/** Rows that ask the learner for a move. They are the plugin's own: FigureFactory never sees them. */
const ASKING = /^(answer|right|wrong)\s*:?\s+(.+)$/i;

function quoted(text: string): string {
  return `"${text.replaceAll('"', "'")}"`;
}

/** The figure's own script: the title the app reads becomes its title, and small slips of the writer's are read as meant. */
export function scriptOf(block: string): string {
  let title = "";
  const rows: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    const row = line.trim();
    if (row === "" || /^kind\s*:/i.test(row) || ASKING.test(row)) continue;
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
  /** What each step points at: its arrows, its moves among them, and its squares. */
  points: Pointed[];
  /** The move asked for at the last position, when one is. */
  question: Question | undefined;
  /** What is wrong with it, for its writer to put right: a move that can't be played, a position that isn't one. */
  wrong: string[];
}

export interface Pointed {
  arrows: { from: number; to: number; hue: string | undefined }[];
  marks: { square: number; hue: string | undefined }[];
}

export interface Question {
  /** Every right move, as people write them. */
  answers: string[];
  right: string;
  wrong: string;
}

/** What the add-on reads of a figure. The versions are pinned to each other, so its shape is known. */
interface Read {
  game: { positions: Position[]; moves: { san: string; move: Move }[] };
  steps: (Pointed & { caption: string; moves: [from: number, to: number] })[];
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
  const { question, wrong } = questionIn(block, game.positions[played.at(-1)!]!);
  const points = steps.map(({ moves: [from, to], arrows, marks }) => ({
    arrows: [...game.moves.slice(from, to).map(({ move }) => ({ from: move.from, to: move.to, hue: undefined })), ...arrows], marks,
  }));
  return { points, question, script, positions: played.map((count) => game.positions[count]!), sans: game.moves.map(({ san }) => san), played, view, captions: steps.map(({ caption }) => caption), wrong: [...result.mustFix.map(plain), ...wrong] };
}

/** The question of a board, if its rows ask one that can be answered; and what its writer has to put right. */
function questionIn(block: string, position: Position): { question: Question | undefined; wrong: string[] } {
  const rows = new Map(block.split(/\r?\n/).flatMap((line) => {
    const [, name, value] = ASKING.exec(line.trim()) ?? [];
    return name === undefined ? [] : [[name.toLowerCase(), value!.trim().replace(/^"(.*)"$/, "$1").trim()] as const];
  }));
  const written = rows.get("answer");
  if (!written) return { question: undefined, wrong: [] };
  const played = written.split(/[\s,;|]+/).filter((word) => word !== "" && !/^(?:or|\d+\.+)$/i.test(word)).map((word) => play(position, word.replace(/^\d+\.+/, "")));
  const wrong = played.flatMap((each) => (each.ok ? [] : [`its answer can't be played: ${each.error}`]));
  const answers = played.flatMap((each) => (each.ok ? [each.san] : []));
  return { question: answers.length ? { answers, right: rows.get("right") ?? "", wrong: rows.get("wrong") ?? "" } : undefined, wrong };
}

/** A note of the engine's without the name of the field it is about, which its writer never wrote. */
function plain(note: string): string {
  return note.replace(/^position\s*:?\s+/, "its position ").replace(/^(?:spec|moves|steps\[\d+\](?:\.\w+)?)\s*:?\s+/, "").replace(/; the board is drawn up to there$/, "");
}
