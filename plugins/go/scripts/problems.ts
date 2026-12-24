/**
 * Makes the problems the plugin ships: `node scripts/problems.ts [games on 9×9] [games on 13×13]` writes `problems.txt`.
 * `node scripts/problems.ts check` goes over those there are once more, and leaves out what isn't sound.
 *
 * KataGo plays games as people of several ranks would. In each position, groups are looked for that live or die by who plays
 * first. For each of those every move near it is tried and judged by a deeper search: a problem is kept only when one or two of
 * them work, all the others plainly fail, and none is in between. Then, over the whole board: every other move there is has to have an
 * answer that refutes it, and what works has to stand whatever is answered near it (`isSound`). How hard it is comes from how likely people of a rank are
 * to find it, by the network that learned from their games.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { adjacent, at, columns, current, ended, group, other, play, read, turn, type Game, type Side } from "../src/rules.ts";
import { positionBlock } from "../src/board.ts";
import { told } from "../src/opponent.ts";
import { captures, isSnapback, type Theme } from "../src/reading.ts";

const [small = 200, middle = 80] = process.argv.slice(2).map(Number);
const PROGRAM = `${process.platform}-${process.arch}/katago`;
const RANKS = ["17k", "14k", "11k", "8k", "5k", "2k"];
/** A group is as good as dead, or alive, past this much of KataGo's certainty, from -1 to 1; in between it can't be asked about. */
const SURE = { dead: 0.88, alive: 0.55 };

class Lines {
  readonly #program;
  readonly #waiting: ((line: string) => void)[] = [];
  onLine: (line: string) => void = (line) => this.#waiting.shift()?.(line);
  constructor(args: string[]) {
    this.#program = spawn(`./${PROGRAM}`, args, { cwd: "engine", env: {}, stdio: ["pipe", "pipe", "ignore"] });
    let text = "";
    this.#program.stdout.setEncoding("utf8").on("data", (more: string) => {
      text += more;
      const lines = text.split("\n");
      text = lines.pop()!;
      for (const line of lines) if (line.trim()) this.onLine(line.trim());
    });
  }
  write(line: string): void {
    this.#program.stdin.write(`${line}\n`);
  }
  next(): Promise<string> {
    return new Promise((resolve) => this.#waiting.push(resolve));
  }
  stop(): void {
    this.#program.kill();
  }
}

/** One that answers many questions at once, by their names. */
class Analysis {
  readonly #lines: Lines;
  readonly #asked = new Map<string, (answer: Answer) => void>();
  #next = 0;
  constructor(args: string[]) {
    this.#lines = new Lines(["analysis", "-config", "analysis.cfg", ...args]);
    this.#lines.onLine = (line) => {
      const answer = JSON.parse(line) as Answer & { id: string; error?: string };
      if (answer.error) throw new Error(answer.error);
      this.#asked.get(answer.id)?.(answer);
      this.#asked.delete(answer.id);
    };
  }
  ask(g: Game, visits: number, more: object = {}): Promise<Answer> {
    const letter = (side: Side) => (side === "black" ? "B" : "W");
    return new Promise((resolve) => {
      const id = String(this.#next++);
      this.#asked.set(id, resolve);
      this.#lines.write(JSON.stringify({
        id, initialPlayer: letter(turn(g)), initialStones: [...current(g)].map(([p, side]) => [letter(side), p]), moves: [], komi: 7.5, boardXSize: g.size, boardYSize: g.size,
        rules: { ko: "POSITIONAL", scoring: "AREA", suicide: false, tax: "NONE", whiteHandicapBonus: "0" }, maxVisits: visits, includeOwnership: true, ...more,
      }));
    });
  }
  stop(): void {
    this.#lines.stop();
  }
}
interface Answer {
  moveInfos: { move: string; pv: string[] }[];
  ownership: number[];
  humanPolicy?: number[];
  rootInfo: { currentPlayer: "B" | "W" };
}

const searching = new Analysis(["-model", "network.bin.gz", "-override-config", "numAnalysisThreads=6,numSearchThreadsPerAnalysisThread=1,maxTime=60,reportAnalysisWinratesAs=BLACK,nnMaxBatchSize=8"]);
const people = new Analysis(["-model", "network.bin.gz", "-human-model", "fetched/human.bin", "-override-config", "numAnalysisThreads=3,numSearchThreadsPerAnalysisThread=1,maxTime=60,reportAnalysisWinratesAs=BLACK,nnMaxBatchSize=4,humanSLProfile=rank_9k"]);

const indexOf = (size: number, p: string): number => (size - Number(p.slice(1))) * size + columns.indexOf(p[0]!);
/** How sure it is that these stones end as `side`'s, from -1 to 1: ownership is told for Black. */
function held(answer: Answer, g: Game, stones: Iterable<string>, side: Side): number {
  const points = [...stones].map((p) => answer.ownership[indexOf(g.size, p)]!);
  return (points.reduce((sum, value) => sum + value, 0) / points.length) * (side === "black" ? 1 : -1);
}
/** The position as one of its own, with `side` to play: nobody knows how it came about. */
const from = (g: Game, side: Side): Game => read(positionBlock(g).replace(/turn: \w+/, `turn: ${side}`));

export interface Problem {
  g: Game;
  task: "capture" | "save";
  target: string;
  keys: string[];
  line: string[];
  themes: Theme[];
  /** How likely a 15 kyu, and a 5 kyu, is to play a move that works, in hundredths. */
  found: [beginner: number, club: number];
}

async function problemsIn(g: Game): Promise<Problem[]> {
  const stones = current(g);
  const side = turn(g);
  const mine = from(g, side);
  const theirs = from(g, other(side));
  const [first, passed] = await Promise.all([searching.ask(mine, 60), searching.ask(theirs, 60)]);
  const found: Problem[] = [];
  const looked = new Set<string>();
  for (const p of stones.keys()) {
    if (looked.has(p)) continue;
    const { chain, liberties } = group(g.size, stones, p);
    for (const q of chain) looked.add(q);
    if (chain.size > 12 || liberties.size > 5 || (chain.size < 2 && liberties.size > 1)) continue;
    const owner = stones.get(p)!;
    const task = owner === side ? "save" : "capture";
    // By who plays first: held by its owner when they do, and lost when they don't.
    const [whenFirst, whenPassed] = [held(first, g, chain, owner), held(passed, g, chain, owner)];
    if (task === "save" ? whenFirst < 0.4 || whenPassed > -0.6 : whenFirst > -0.6 || whenPassed < 0.4) continue;
    const problem = await problemAbout(mine, theirs, p, chain, liberties, task, owner);
    if (problem) found.push(problem);
  }
  return found;
}

async function problemAbout(mine: Game, theirs: Game, target: string, chain: Set<string>, liberties: Set<string>, task: Problem["task"], owner: Side): Promise<Problem | undefined> {
  // Were nothing done, it would be plain: else there is nothing to answer.
  const idle = held(await searching.ask(theirs, 400), mine, chain, owner);
  if (task === "save" ? idle > -SURE.dead : idle < SURE.alive) return undefined;
  const near = new Set([...chain, ...liberties]);
  for (let k = 0; k < 3; k++) for (const p of [...near]) for (const q of adjacent(mine.size, p)) near.add(q);
  const tried = (await Promise.all([...near].filter((p) => !current(mine).has(p)).map(async (p) => {
    try {
      const next = play(mine, p);
      // Taken off at once is as dead as it gets.
      if (!current(next).has(target)) return { p, works: true, isClear: true };
      const sure = held(await searching.ask(from(next, turn(next)), 300), next, chain, owner);
      return task === "save" ? { p, works: sure > SURE.alive, isClear: sure > SURE.alive || sure < -SURE.alive } : { p, works: sure < -SURE.dead, isClear: sure < -SURE.dead || sure > SURE.alive };
    } catch {
      return undefined;
    }
  }))).filter((each) => each !== undefined);
  const keys = tried.filter(({ works }) => works).map(({ p }) => p);
  if (keys.length < 1 || keys.length > 2 || tried.length < 4 || tried.some(({ isClear }) => !isClear)) return undefined;
  // Once more, and longer, for what it will be graded by; and nothing far away does as well.
  const best = await searching.ask(mine, 800);
  const bestMove = best.moveInfos[0]!.move.toUpperCase();
  if (!keys.includes(bestMove) && task === "save" && !near.has(bestMove)) return undefined;
  for (const key of keys) {
    const next = play(mine, key);
    if (!current(next).has(target)) continue;
    const sure = held(await searching.ask(from(next, turn(next)), 1500), next, chain, owner);
    if (task === "save" ? sure < SURE.alive : sure > -SURE.dead) return undefined;
  }
  const key = keys.includes(bestMove) ? bestMove : keys[0]!;
  const line = await lineAfter(play(mine, key), target, task);
  if (!line) return undefined;
  const themes = await themesOf(mine, theirs, key, target, chain, liberties, task, owner);
  const [beginner, club] = await Promise.all(["rank_15k", "rank_5k"].map(async (humanSLProfile) => {
    const { humanPolicy } = await people.ask(mine, 1, { includePolicy: true, overrideSettings: { humanSLProfile } });
    return keys.reduce((sum, p) => sum + Math.max(0, humanPolicy![indexOf(mine.size, p)]!), 0);
  }));
  return { g: mine, task, target, keys: [key, ...keys.filter((p) => p !== key)], line, themes, found: [Math.round(100 * beginner!), Math.round(100 * club!)] };
}

/** How it goes on, both sides playing their best about it: until the stones are off, or have room. */
async function lineAfter(g: Game, target: string, task: Problem["task"]): Promise<string[] | undefined> {
  let now = g;
  const line = [g.moves.at(-1)!];
  const owner = current(g).get(target);
  for (let k = 0; k < 14 && current(now).has(target); k++) {
    const { chain, liberties } = group(now.size, current(now), target);
    if (task === "save" && k >= 2 && liberties.size > 2) break;
    const near = new Set([...chain, ...liberties].flatMap((p) => [p, ...adjacent(now.size, p)]).flatMap((p) => [p, ...adjacent(now.size, p)]));
    const answer = await searching.ask(from(now, turn(now)), 400);
    const move = answer.moveInfos[0]!.move.toUpperCase();
    // Whoever has lost it plays elsewhere: there the line ends.
    if (move === "PASS" || !near.has(move)) break;
    try {
      now = play(now, move);
    } catch {
      break;
    }
    line.push(move);
  }
  if (task === "save" && !current(now).has(target)) return undefined;
  if (task === "save" && owner && group(now.size, current(now), target).liberties.size < 2) return undefined;
  return line;
}

async function themesOf(mine: Game, theirs: Game, key: string, target: string, chain: Set<string>, liberties: Set<string>, task: Problem["task"], owner: Side): Promise<Theme[]> {
  const themes: Theme[] = [task];
  const next = play(mine, key);
  const isOff = !current(next).has(target);
  if (liberties.size === 1) themes.push("atari");
  if (task === "save") {
    if (!isOff && chain.size >= 4 && group(next.size, current(next), target).liberties.size <= 5 && isEnclosed(mine, target, owner)) themes.push("life");
    return themes;
  }
  if (isOff) return themes;
  const ataris = captures(next, target);
  if (ataris !== undefined && ataris >= 2) themes.push("ladder");
  if (isSnapback(next, key, target)) themes.push("snapback");
  const after = group(next.size, current(next), target);
  // Shut in already, it is caught by having no eyes, and not by a net.
  if (liberties.size <= 3 && after.liberties.size >= 2 && !liberties.has(key) && !themes.includes("snapback") && !isEnclosed(mine, target, owner)) themes.push("net");
  const inAtari = (g: Game): Set<string> => new Set([...current(g)].filter(([p, side]) => side === owner && group(g.size, current(g), p).liberties.size === 1).map(([p]) => [...group(g.size, current(g), p).chain].sort()[0]!));
  if (inAtari(next).size >= 2 && inAtari(mine).size === 0) themes.push("doubleAtari");
  if (chain.size >= 4 && liberties.size >= 2 && !themes.includes("ladder") && !themes.includes("net") && isEnclosed(mine, target, owner)) themes.push("life");
  // A race: whoever is slower loses stones of their own.
  const [without, withIt] = await Promise.all([searching.ask(theirs, 200), searching.ask(from(next, turn(next)), 200)]);
  const touching = new Set([...chain].flatMap((p) => adjacent(mine.size, p)).filter((p) => current(mine).get(p) === other(owner)));
  for (const p of touching) {
    const own = group(mine.size, current(mine), p).chain;
    if (own.size >= 2 && held(without, mine, own, other(owner)) < -0.7 && held(withIt, mine, own, other(owner)) > 0.7) {
      themes.push("race");
      break;
    }
  }
  return themes;
}

/** Whether the empty points a group can run to are few, and shut in by the other side: it has to live where it is. */
function isEnclosed(g: Game, target: string, owner: Side): boolean {
  const reached = new Set(group(g.size, current(g), target).liberties);
  for (const p of reached) {
    if (reached.size > 9) return false;
    for (const q of adjacent(g.size, p)) if (current(g).get(q) !== other(owner) && !(current(g).get(q) === owner)) reached.add(q);
  }
  return reached.size <= 9;
}

/** Games as people of two ranks near each other would play them. */
async function games(size: number, count: number): Promise<Game[]> {
  const jobs = Array.from({ length: count }, (_, k) => k);
  const made: Game[] = [];
  await Promise.all(Array.from({ length: 5 }, async (_, w) => {
    const engine = new Lines(["gtp", "-config", "play.cfg", "-model", "network.bin.gz", "-human-model", "fetched/human.bin", "-override-config", `humanSLProfile=rank_${RANKS[w % RANKS.length]},defaultBoardSize=${size},maxVisits=2`]);
    const say = async (line: string): Promise<string> => {
      const heard = engine.next();
      engine.write(line);
      return (await heard).slice(1).trim();
    };
    for (let k = jobs.shift(); k !== undefined; k = jobs.shift()) {
      let g = read(`kind: go.board\nsize: ${size}`);
      for (const line of [...told(g), "clear_board", "clear_cache", `kata-set-param humanSLProfile rank_${RANKS[k % RANKS.length]}`]) await say(line);
      while (!ended(g) && g.moves.length < size * size * 0.85) {
        const move = (await say(`genmove ${turn(g) === "black" ? "B" : "W"}`)).toUpperCase();
        try {
          g = play(g, move);
        } catch {
          break;
        }
      }
      made.push(g);
    }
    engine.stop();
  }));
  return made;
}

const row = ({ g, task, target, keys, line, themes, found }: Problem): string => {
  const list = (side: Side) => [...current(g)].filter(([, s]) => s === side).map(([p]) => p).join(" ");
  return [g.size, turn(g), list("black"), list("white"), task, target, keys.join(" "), line.join(" "), themes.join(" "), ...found].join("|");
};
const write = (): void => writeFileSync("problems.txt", `${kept.map(row).join("\n")}\n`);
const kept: Problem[] = [];

/**
 * Whether what the learner is told is so. A move elsewhere can leave a group as it should be only because the other side has something
 * better to do than to take it, or to save it: so for each move that doesn't work, an answer is looked for that shows it.
 */
async function isSound({ g, task, target, keys }: Problem): Promise<boolean> {
  const stones = current(g);
  const owner = stones.get(target)!;
  const { chain, liberties } = group(g.size, stones, target);
  // How the group stands once `reply` is played too, for its owner.
  const standing = async (now: Game, reply: string): Promise<number | undefined> => {
    try {
      const next = play(now, reply);
      return current(next).has(target) ? held(await searching.ask(from(next, turn(next)), 200), next, chain, owner) : -1;
    } catch {
      return undefined;
    }
  };
  const isWell = (sure: number): boolean => (task === "save" ? sure > SURE.alive : sure < -SURE.alive);
  const isIll = (sure: number): boolean => (task === "save" ? sure < -SURE.alive : sure > SURE.alive);
  const near = new Set([...chain, ...liberties]);
  for (let k = 0; k < 2; k++) for (const p of [...near]) for (const q of adjacent(g.size, p)) near.add(q);
  for (const key of keys) {
    const now = play(g, key);
    if (!current(now).has(target)) continue;
    const after = await Promise.all([...near].map((reply) => standing(now, reply)));
    if (after.some((sure) => sure !== undefined && !isWell(sure))) return false;
  }
  const best = (await searching.ask(from(g, other(turn(g))), 400)).moveInfos.slice(0, 3).map(({ move }) => move.toUpperCase());
  const answers = [...new Set([...keys, ...best, ...liberties])];
  const all = columns.slice(0, g.size).split("").flatMap((file) => Array.from({ length: g.size }, (_, n) => `${file}${n + 1}`)).filter((p) => !stones.has(p) && !keys.includes(p));
  const refuted = await Promise.all(all.map(async (p) => {
    let now: Game;
    try {
      now = play(g, p);
    } catch {
      return true;
    }
    if (!current(now).has(target)) return false;
    for (const reply of [...answers, ...(await searching.ask(from(now, turn(now)), 200)).moveInfos.slice(0, 2).map(({ move }) => move.toUpperCase())]) {
      const sure = await standing(now, reply);
      if (sure !== undefined && isIll(sure)) return true;
    }
    return false;
  }));
  return refuted.every(Boolean);
}

/** Leaves out what isn't sound, and writes the rest. */
async function check(problems: readonly Problem[]): Promise<void> {
  const jobs = [...problems];
  kept.length = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let problem = jobs.shift(); problem; problem = jobs.shift()) {
      if (await isSound(problem)) kept.push(problem);
      if (jobs.length % 20 === 0) console.log(`${jobs.length} to check, ${kept.length} sound`);
      if (kept.length) write();
    }
  }));
}
function readKept(): Problem[] {
  return readFileSync("problems.txt", "utf8").split("\n").filter(Boolean).map((line) => {
    const [size, side, black, white, task, target, keys, after, themes, beginner, club] = line.split("|") as [string, Side, string, string, Problem["task"], string, string, string, string, string, string];
    const g = read(`kind: go.board\nsize: ${size}\nturn: ${side}\nblack: ${black}\nwhite: ${white}`);
    return { g, task, target, keys: keys.split(" "), line: after.split(" "), themes: (themes.split(" ") as Theme[]).filter((theme) => theme !== "net" || !isEnclosed(g, target, current(g).get(target)!)), found: [Number(beginner), Number(club)] };
  });
}
const seen = new Set<string>();
const isOnlyCheck = process.argv[2] === "check";
for (const [size, count] of isOnlyCheck ? [] : [[9, small], [13, middle]] as const) {
  const played = count ? await games(size, count) : [];
  console.log(`${played.length} games on ${size}×${size}, ${played.reduce((sum, g) => sum + g.moves.length, 0)} moves`);
  const jobs = [...played];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let g = jobs.shift(); g; g = jobs.shift()) {
      const had = new Set<string>();
      for (let n = 10; n < g.moves.length; n++) {
        if (g.moves[n - 1] === "PASS") break;
        for (const problem of await problemsIn(at(g, n))) {
          // The same group a move later is the same problem, or nearly.
          const same = `${problem.task} ${problem.keys.join()}`;
          const key = positionBlock(problem.g);
          if (had.has(same) || seen.has(key + same)) continue;
          had.add(same);
          seen.add(key + same);
          kept.push(problem);
          write();
        }
      }
      if (jobs.length % 10 === 0) console.log(`${jobs.length} games left, ${kept.length} problems`);
    }
  }));
}
await check(isOnlyCheck ? readKept() : [...kept]);
write();
for (const theme of ["capture", "save", "atari", "ladder", "net", "snapback", "doubleAtari", "life", "race"] as const) console.log(theme.padEnd(12), kept.filter(({ themes }) => themes.includes(theme)).length);
searching.stop();
people.stop();
