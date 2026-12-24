/**
 * Chooses the puzzles the plugin ships, from Lichess's collection (CC0): https://database.lichess.org/#puzzles
 *
 *   node scripts/puzzles.ts lichess_db_puzzle.csv.zst
 *
 * writes `puzzles.csv`: for every theme and difficulty, those played most among the well liked and surely rated.
 */
import { createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createZstdDecompress } from "node:zlib";
import { bandOf, exerciseOf, type Puzzle, type Theme, THEMES } from "../src/puzzles.ts";

const EACH = 80;
const known = new Set(Object.keys(THEMES));
const best = new Map<string, { plays: number; puzzle: Puzzle }[]>();
let read = 0;

for await (const line of createInterface({ input: createReadStream(process.argv[2]!).pipe(createZstdDecompress()) })) {
  const [id, fen, moves, rated, deviation, popularity, plays, named] = line.split(",") as string[];
  const rating = Number(rated);
  read++;
  if (!(rating >= 400 && rating < 2300) || Number(deviation) > 90 || Number(popularity) < 88 || Number(plays) < 500) continue;
  const themes = named!.split(" ").filter((theme): theme is Theme => known.has(theme));
  const puzzle = { id: id!, rating, fen: fen!, moves: moves!.split(" "), themes };
  for (const theme of themes) {
    const key = `${theme} ${bandOf(rating)}`;
    const list = best.get(key) ?? [];
    best.set(key, list);
    if (list.length >= EACH && list.at(-1)!.plays >= Number(plays)) continue;
    list.push({ plays: Number(plays), puzzle });
    list.sort((a, b) => b.plays - a.plays);
    list.length = Math.min(list.length, EACH);
  }
}

const chosen = new Map([...best.values()].flat().map(({ puzzle }) => [puzzle.id, puzzle]));
const kept = [...chosen.values()].filter((puzzle) => exerciseOf(puzzle, new Set()) !== undefined).sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1));
writeFileSync("puzzles.csv", kept.map(({ id, rating, fen, moves, themes }) => `${[id, rating, fen, moves.join(" "), themes.join(" ")].join(",")}\n`).join(""));
console.log(`${kept.length} of ${read} puzzles; ${chosen.size - kept.length} couldn't be played out.`);
for (const theme of Object.keys(THEMES)) console.log(theme.padEnd(20), [1, 2, 3].map((band) => kept.filter(({ rating, themes }) => bandOf(rating) === band && themes.includes(theme as Theme)).length).join("\t"));
