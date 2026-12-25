import { play, type Position, readFen, squareOf, writeFen } from "figurefactory-chess/rules";
import { written } from "./check.ts";

/**
 * Puzzles that count: positions from games people played, from Lichess's collection (`scripts/puzzles.ts`), each with one
 * move that is clearly best and a rating from the people who tried it. The app asks for some about a concept's topics, for
 * practice and checks; the learner answers with a move on the board, and that move is compared here with the one that is right.
 */

/** What a puzzle can be about, in Lichess's words, and how it is said to a learner once it may be. */
export const THEMES = {
  fork: "a fork: one piece attacks two things at once",
  pin: "a pin: a piece can't move without losing what stands behind it",
  skewer: "a skewer: the piece in front must move, and the one behind it falls",
  discoveredAttack: "a discovered attack: one piece moves, and opens the line of another",
  discoveredCheck: "a discovered check",
  doubleCheck: "a double check: only the king can answer it",
  capturingDefender: "removing the defender",
  deflection: "deflection: a defender is drawn away from what it guards",
  attraction: "a decoy: a piece is drawn to a worse square",
  interference: "interference: a piece is put between a defender and what it guards",
  intermezzo: "an in-between move, before the one that was expected",
  xRayAttack: "an X-ray: a piece works through another one",
  clearance: "clearing a square or a line for another piece",
  hangingPiece: "a piece that isn't defended well enough",
  trappedPiece: "a piece that has nowhere to go",
  sacrifice: "a sacrifice",
  quietMove: "a quiet move, with no check or capture",
  zugzwang: "zugzwang: whoever has to move loses by it",
  defensiveMove: "a precise defense",
  exposedKing: "a king without cover",
  kingsideAttack: "an attack on the castled king",
  attackingF2F7: "the weak square f2 or f7",
  backRankMate: "a back-rank mate",
  smotheredMate: "a smothered mate",
  mateIn1: "mate in one",
  mateIn2: "mate in two",
  mateIn3: "mate in three",
  promotion: "a pawn that becomes a queen",
  underPromotion: "a pawn that becomes something other than a queen",
  advancedPawn: "a pawn far up the board",
  enPassant: "taking en passant",
  castling: "castling",
  pawnEndgame: "a pawn ending",
  rookEndgame: "a rook ending",
  queenEndgame: "a queen ending",
  bishopEndgame: "a bishop ending",
  knightEndgame: "a knight ending",
  endgame: "an ending",
  long: "looking three moves ahead",
  veryLong: "looking four moves ahead or more",
} as const satisfies Record<string, string>;
export type Theme = keyof typeof THEMES;

/** Themes that say what kind of position it is, or how long, and not what the idea in it is. */
const NO_IDEA: ReadonlySet<Theme> = new Set(["endgame", "long", "veryLong", "pawnEndgame", "rookEndgame", "queenEndgame", "bishopEndgame", "knightEndgame"]);

/** Themes that say how a puzzle is solved better than any other it has. */
const TELLING: ReadonlySet<Theme> = new Set(["mateIn1", "mateIn2", "mateIn3", "backRankMate", "smotheredMate", "underPromotion", "fork", "skewer"]);

const TACTICS: readonly Theme[] = ["fork", "pin", "skewer", "discoveredAttack", "capturingDefender", "deflection", "attraction", "hangingPiece", "mateIn2"];
const MATES: readonly Theme[] = ["mateIn1", "mateIn2"];
const PATTERNS: readonly Theme[] = ["backRankMate", "smotheredMate", "mateIn2", "mateIn3"];
const CALCULATION: readonly Theme[] = ["long", "veryLong"];
const DEFENCE: readonly Theme[] = ["defensiveMove"];
const KING: readonly Theme[] = ["exposedKing", "kingsideAttack", "attackingF2F7"];
const HANGING: readonly Theme[] = ["hangingPiece"];

/**
 * What a concept's title may say, and what its puzzles are then about. The same words are the topics in `plugin.json`:
 * a concept that has none of them (a repertoire, a plan, the clock) keeps the practice it had.
 */
export const TOPICS: Readonly<Record<string, readonly Theme[]>> = {
  "fork": ["fork"], "forks": ["fork"], "double attack": ["fork"], "double attacks": ["fork"],
  "pin": ["pin"], "pins": ["pin"], "skewer": ["skewer"], "skewers": ["skewer"],
  "discovered attack": ["discoveredAttack"], "discovered attacks": ["discoveredAttack"], "discovered check": ["discoveredCheck"], "discovered checks": ["discoveredCheck"],
  "double check": ["doubleCheck"], "double checks": ["doubleCheck"],
  "removing the defender": ["capturingDefender"], "removing defenders": ["capturingDefender"], "deflection": ["deflection"], "decoy": ["attraction"], "decoys": ["attraction"],
  "interference": ["interference"], "zwischenzug": ["intermezzo"], "x ray": ["xRayAttack"], "clearance": ["clearance"],
  "hanging pieces": HANGING, "undefended pieces": HANGING, "piece values": HANGING, "trapped piece": ["trappedPiece"], "trapped pieces": ["trappedPiece"],
  "sacrifice": ["sacrifice"], "sacrifices": ["sacrifice"], "quiet moves": ["quietMove"], "zugzwang": ["zugzwang"],
  "defending": DEFENCE, "blunder check": [...HANGING, ...DEFENCE], "blunders": [...HANGING, ...DEFENCE],
  "castled king": KING, "attacking the king": KING, "king attack": KING,
  "back rank": ["backRankMate"], "smothered mate": ["smotheredMate"], "mating patterns": PATTERNS, "checkmate patterns": PATTERNS, "mating nets": PATTERNS,
  "checkmate": MATES, "checkmates": MATES, "mate in one": ["mateIn1"], "mate in 1": ["mateIn1"], "mate in two": ["mateIn2"], "mate in 2": ["mateIn2"], "mate in three": ["mateIn3"], "mate in 3": ["mateIn3"],
  "promotion": ["promotion"], "underpromotion": ["underPromotion"], "en passant": ["enPassant"],
  "pawn endgame": ["pawnEndgame"], "pawn endgames": ["pawnEndgame"], "rook and pawn endgame": ["rookEndgame"], "rook and pawn endgames": ["rookEndgame"], "queen and pawn endgame": ["queenEndgame"], "queen and pawn endgames": ["queenEndgame"], "rook endgame": ["rookEndgame"], "queen endgame": ["queenEndgame"], "bishop endgame": ["bishopEndgame"], "knight endgame": ["knightEndgame"], "pawn endings": ["pawnEndgame"], "rook endgames": ["rookEndgame"], "rook endings": ["rookEndgame"], "queen endgames": ["queenEndgame"], "bishop endgames": ["bishopEndgame"], "knight endgames": ["knightEndgame"],
  "endgame": ["endgame"], "endgames": ["endgame"], "endings": ["endgame"],
  "calculation": CALCULATION, "calculating": CALCULATION,
  "tactic": TACTICS, "tactics": TACTICS, "tactical": TACTICS, "combinations": TACTICS, "puzzles": TACTICS,
};

export interface Puzzle {
  id: string;
  rating: number;
  /** The position before the other side's move that makes it a puzzle. */
  fen: string;
  /** That move, and then the solution, as the squares they go from and to. */
  moves: string[];
  themes: Theme[];
}

/** How hard, by the rating of the people who solve half of them. */
const BANDS = [[0, 1100], [1100, 1600], [1600, 2300]] as const;
export const bandOf = (rating: number): number => BANDS.findIndex(([, below]) => rating < below) + 1;

export function readPuzzles(text: string): Puzzle[] {
  return text.split("\n").filter(Boolean).map((line) => {
    const [id, rating, fen, moves, themes] = line.split(",") as [string, string, string, string, string];
    return { id, rating: Number(rating), fen, moves: moves.split(" "), themes: themes.split(" ") as Theme[] };
  });
}

/** What the topics are about: a topic said inside another ("endgames" in "rook endgames") adds nothing of its own. */
export function themesOf(topics: readonly string[]): Set<Theme> {
  const known = topics.filter((topic) => Object.hasOwn(TOPICS, topic));
  return new Set(known.filter((topic) => !known.some((other) => other !== topic && ` ${other} `.includes(` ${topic} `))).flatMap((topic) => TOPICS[topic]!));
}

/** One puzzle as the app takes it: what is asked, the board, what is right and why, and hints. */
export interface Exercise {
  ask: string;
  block: string;
  key: { fen: string; moves: string[] };
  answer: string;
  solution: string;
  solved: string;
  hints: string[];
  difficulty: number;
}

const NAMES: Readonly<Record<string, string>> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

/** The puzzle as it is asked, played out by the rules; nothing when a move of it can't be played. */
export function exerciseOf({ id, rating, fen, moves, themes }: Puzzle, about: ReadonlySet<Theme>): Exercise | undefined {
  const start = readFen(fen);
  const before = start.ok ? play(start.position, moves[0]!) : undefined;
  if (!before?.ok) return undefined;
  const { position } = before;
  const sans: string[] = [];
  let at: Position = position;
  for (const move of moves.slice(1)) {
    const played = play(at, move);
    if (!played.ok) return undefined;
    sans.push(played.san);
    at = played.position;
  }
  const side = position.turn === "w" ? "White" : "Black";
  const other = position.turn === "w" ? "Black" : "White";
  const mate = /^mateIn(\d)$/.exec(themes.find((theme) => theme.startsWith("mateIn")) ?? "")?.[1];
  const view = position.turn === "b" ? "\nview black" : "";
  const standing = writeFen(position);
  const first = moves[1]!;
  const piece = NAMES[position.board[squareOf(first.slice(0, 2))!]!.toLowerCase()]!;
  // The idea the learner is studying first, then what says the most.
  const says = (theme: Theme): number => (about.has(theme) ? 0 : TELLING.has(theme) ? 1 : 2);
  const ideas = [...themes].sort((a, b) => says(a) - says(b)).filter((theme) => !NO_IDEA.has(theme)).slice(0, 2).map((theme) => THEMES[theme]);
  return {
    ask: `${other} has just played ${before.san}. ${side} to move: ${mate ? `find the move that mates in ${mate}` : "find the best move"}.`,
    block: `kind: chess.board\ntitle: ${side} to move\nposition "${standing}"${view}`,
    key: { fen: standing, moves: moves.slice(1) },
    answer: sans[0]!,
    solution: `The moves: ${written(position.fullmove, position.turn, sans)}.${ideas.length ? ` The idea: ${ideas.join("; ")}.` : ""} From a game on Lichess, where players rate this puzzle ${rating} (${id}).`,
    solved: `kind: chess.board\ntitle: The solution\nposition "${standing}"${view}\nmoves "${sans.join(" ")}"`,
    hints: [...(ideas[0] ? [`Look for ${ideas[0]}.`] : ["Look at every check, capture and threat, and at what the other side would answer."]), `It is a move of the ${piece} on ${first.slice(0, 2)}.`],
    difficulty: bandOf(rating),
  };
}

export interface Wanted {
  topics: readonly string[];
  count: number;
  difficulty: number;
  /** The boards of those the learner had. */
  avoid: readonly string[];
}

/** Puzzles about the topics, by chance among those as hard as asked, then from the nearest; none the learner had. */
export function pose(puzzles: readonly Puzzle[], { topics, count, difficulty, avoid }: Wanted, chance: () => number = Math.random): Exercise[] {
  const about = themesOf(topics);
  const had = avoid.join("\n");
  const fitting = puzzles.filter(({ themes }) => themes.some((theme) => about.has(theme)))
    .map((puzzle) => ({ puzzle, far: Math.abs(bandOf(puzzle.rating) - difficulty), by: chance() }))
    .sort((a, b) => a.far - b.far || a.by - b.by);
  const found: Exercise[] = [];
  for (const { puzzle } of fitting) {
    if (found.length >= count) break;
    const exercise = exerciseOf(puzzle, about);
    if (exercise && !had.includes(exercise.key.fen)) found.push(exercise);
  }
  return found;
}

/** Whether a move is the one that is right; any that mates is. Null when it isn't a puzzle of this plugin's, or no move that can be played. */
export function gradeMove(key: unknown, answer: unknown): { score: number; feedback: string } | null {
  const { fen, moves } = (key ?? {}) as Partial<Exercise["key"]>;
  if (typeof fen !== "string" || !Array.isArray(moves) || typeof moves[0] !== "string") return null;
  const read = readFen(fen);
  const right = read.ok ? play(read.position, moves[0]) : undefined;
  if (!read.ok || !right?.ok) return null;
  const given = typeof answer === "string" ? play(read.position, answer) : undefined;
  // No answer the board gives: not counted, rather than counted as wrong.
  if (!given?.ok) return null;
  if (given.uci === right.uci) return { score: 1, feedback: `${right.san} is the move.` };
  if (given.san.endsWith("#")) return { score: 1, feedback: `${given.san} is mate.` };
  return { score: 0, feedback: `Not ${given.san}. The move was ${right.san}.` };
}
