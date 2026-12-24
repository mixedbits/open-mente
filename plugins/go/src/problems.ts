import { positionBlock } from "./board.ts";
import { THEMES, type Theme } from "./reading.ts";
import { at, current, group, play, read, type Game, type Side } from "./rules.ts";

/**
 * Problems that count: groups in games KataGo played as people of several ranks do, which live or die by who plays first, with
 * one or two moves that work and every other near them that plainly doesn't (`scripts/problems.ts`). The app asks for some about a
 * concept's topics, for practice and checks; the learner answers with a stone on the board, and that point is compared here.
 */

export interface Problem {
  size: number;
  turn: Side;
  black: string;
  white: string;
  task: "capture" | "save";
  target: string;
  /** Every move that works, the best first. */
  keys: string[];
  /** How it goes on from the best. */
  line: string[];
  themes: Theme[];
  level: number;
}

/** How hard, by how likely a 15 kyu is, in hundredths, to play a move that works: the easier half, a third, and the rest. */
export function levelOf(beginner: number): number {
  return beginner >= 90 ? 1 : beginner >= 60 ? 2 : 3;
}

export function readProblems(text: string): Problem[] {
  return text.split("\n").filter(Boolean).map((row) => {
    const [size, turn, black, white, task, target, keys, line, themes, beginner] = row.split("|") as [string, Side, string, string, Problem["task"], string, string, string, string, string];
    return { size: Number(size), turn, black, white, task, target, keys: keys.split(" "), line: line.split(" "), themes: themes.split(" ") as Theme[], level: levelOf(Number(beginner)) };
  });
}

const ALL: readonly Theme[] = ["capture", "save"];
/**
 * What a concept's title may say, and what its problems are then about. The same words are the topics in `plugin.json`: a
 * concept that has none of them (an opening, a plan, counting) keeps the practice it had. So does one there are too few for yet:
 * snapbacks seldom come up in games. Double atari does too, and has the problems about atari, which its title names: the app looks for
 * the words alone.
 */
export const TOPICS: Readonly<Record<string, readonly Theme[]>> = {
  "atari": ["atari"],
  "capturing stones": ["capture"], "capture stones": ["capture"], "captures": ["capture"], "how to capture": ["capture"], "liberties": ["atari"],
  "saving stones": ["save"], "escaping": ["save"], "escape": ["save"], "rescuing stones": ["save"],
  "ladder": ["ladder"], "ladders": ["ladder"], "net": ["net"], "nets": ["net"], "geta": ["net"],
  "life and death": ["life"], "two eyes": ["life"], "eye space": ["life"], "making eyes": ["life"], "living groups": ["life"],
  "capturing race": ["race"], "capturing races": ["race"], "semeai": ["race"],
  "tesuji": ["net", "snapback", "doubleAtari", "ladder", "race"], "tactics": ALL, "tactical": ALL, "reading ahead": ALL, "tsumego": ALL, "go problems": ALL,
};

/** What the topics are about: a topic said inside another ("atari" in "double atari") adds nothing of its own. */
export function themesOf(topics: readonly string[]): Set<Theme> {
  const known = topics.filter((topic) => Object.hasOwn(TOPICS, topic));
  return new Set(known.filter((topic) => !known.some((other) => other !== topic && ` ${other} `.includes(` ${topic} `))).flatMap((topic) => TOPICS[topic]!));
}

/** One problem as the app takes it. */
export interface Exercise {
  ask: string;
  block: string;
  key: { block: string; target: string; task: Problem["task"]; moves: string[] };
  answer: string;
  solution: string;
  solved: string;
  hints: string[];
  difficulty: number;
}

const NAMES: Record<Side, string> = { black: "Black", white: "White" };
/** Themes that say how it is done, and not only what is wanted. */
const IDEAS: readonly Theme[] = ["snapback", "ladder", "net", "doubleAtari", "race", "life", "atari"];

export function boardOf({ size, turn, black, white }: Pick<Problem, "size" | "turn" | "black" | "white">): Game {
  return read(["kind: go.board", `size: ${size}`, `turn: ${turn}`, `black: ${black}`, `white: ${white}`].join("\n"));
}

/** The problem as it is asked, played out by the rules; nothing when a move of it can't be played. */
export function exerciseOf(problem: Problem, about: ReadonlySet<Theme>): Exercise | undefined {
  const { size, turn, task, target, keys, line, themes, level } = problem;
  try {
    const game = boardOf(problem);
    const stones = current(game);
    const owner = stones.get(target)!;
    const { chain } = group(size, stones, target);
    let end = game;
    for (const move of line) end = play(end, move);
    for (const move of keys) play(game, move);
    const block = positionBlock(game);
    const wanted = `${task === "capture" ? "capture" : "save"} the marked ${owner} ${chain.size === 1 ? "stone" : "stones"}`;
    const ideas = IDEAS.filter((theme) => themes.includes(theme)).sort((a, b) => Number(about.has(b)) - Number(about.has(a)));
    const idea = ideas[0];
    const isOff = !current(end).has(target);
    return {
      ask: `${NAMES[turn]} to play: ${wanted}.`,
      block: `${block}\ntitle: ${NAMES[turn]} to play\nmark: ${[...chain].join(" ")}`,
      key: { block, target, task, moves: keys },
      answer: keys[0]!,
      solution: `${keys[0]} ${task === "capture" ? (isOff ? "takes them" : "catches them: whatever comes, they can't be saved") : "saves them"}.${keys.length > 1 ? ` ${keys.slice(1).join(" and ")} ${keys.length > 2 ? "work" : "works"} too.` : ""}${idea ? ` The idea is ${THEMES[idea]}.` : ""}${line.length > 1 ? " The board plays how it can go on." : ""}`,
      solved: `${block}\ntitle: The solution\nmoves: ${line.join(" ")}`,
      hints: [idea ? `Think of ${THEMES[idea]}.` : "Count the liberties on both sides first.", `Look around ${near(size, keys[0]!)}.`],
      difficulty: level,
    };
  } catch {
    return undefined;
  }
}

/** Which part of the board a point is in, in words: enough to look there, and not to know it. */
function near(size: number, point: string): string {
  const file = "ABCDEFGHJKLMNOPQRST".indexOf(point[0]!);
  const rank = Number(point.slice(1)) - 1;
  const third = (n: number): number => Math.floor((3 * n) / size);
  const [across, up] = [["left", "", "right"][third(file)]!, ["lower", "", "upper"][third(rank)]!];
  return across || up ? `the ${[up, across].filter(Boolean).join(" ")}${across && up ? "" : " side"}` : "the middle";
}

export interface Wanted {
  topics: readonly string[];
  count: number;
  difficulty: number;
  /** The boards of those the learner had. */
  avoid: readonly string[];
}

/** The stones of a block, whatever else stands in it. */
const stonesIn = (block: string): string => block.split("\n").filter((row) => /^(?:size|turn|black|white):/.test(row)).join("\n");

/** Problems about the topics, by chance among those as hard as asked, then from the nearest; none the learner had. */
export function pose(problems: readonly Problem[], { topics, count, difficulty, avoid }: Wanted, chance: () => number = Math.random): Exercise[] {
  const about = themesOf(topics);
  const had = new Set(avoid.map(stonesIn));
  const fitting = problems.filter(({ themes }) => themes.some((theme) => about.has(theme)))
    .map((problem) => ({ problem, far: Math.abs(problem.level - difficulty), by: chance() }))
    .sort((a, b) => a.far - b.far || a.by - b.by);
  const found: Exercise[] = [];
  for (const { problem } of fitting) {
    if (found.length >= count) break;
    const exercise = exerciseOf(problem, about);
    if (!exercise || had.has(stonesIn(exercise.block))) continue;
    had.add(stonesIn(exercise.block));
    found.push(exercise);
  }
  return found;
}

/** Whether a point is one of those that work. Null when it isn't a problem of this plugin's, or no stone can go there. */
export function gradePoint(key: unknown, answer: unknown): { score: number; feedback: string } | null {
  const { block, target, moves, task } = (key ?? {}) as Partial<Exercise["key"]>;
  if (typeof block !== "string" || typeof target !== "string" || !Array.isArray(moves) || typeof moves[0] !== "string" || typeof answer !== "string" || answer === "PASS") return null;
  try {
    const game = at(read(block), 0);
    const next = play(game, answer);
    if (moves.includes(answer) || (task === "capture" && !current(next).has(target))) return { score: 1, feedback: `${answer} is the move.` };
    return { score: 0, feedback: `Not ${answer}. The move was ${moves.join(" or ")}.` };
  } catch {
    return null;
  }
}
