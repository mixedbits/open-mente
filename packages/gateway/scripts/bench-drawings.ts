/**
 * How long the drawings made by code (LR4) take to draw, and how big they are: a check run by hand, not shipped.
 *
 *     node packages/gateway/scripts/bench-drawings.ts
 *
 * Draws each line of a set (every kind, a few of each) many times and prints the median time of one round of the set
 * and the bytes of its pictures.
 */
import { drawingsIn } from "../src/draw/drawings.ts";

const SET = [
  "ten-frame 0",
  "ten-frame 7",
  "ten-frame 14",
  "ten-frame 20",
  "number-line 0 10",
  "number-line 0 10 3 7",
  "number-line -20 20 -5 5",
  "number-line 0 100 50 51",
  "fraction-bars 1/2",
  "fraction-bars 3/4 2/3 0/1 12/12",
  "hundred-chart",
  "hundred-chart 5 10 15 20 25 30 35 40 45 50",
  "algebra-tiles 1 3 -2",
  "algebra-tiles 4 8 12",
  "algebra-tiles -2 -3 -5",
];
const ROUNDS = 400;
const WARM = 100;

const round = () => SET.reduce((bytes, line) => bytes + drawingsIn(line)[0]!.svg.length, 0);
for (let i = 0; i < WARM; i++) round();
const times: number[] = [];
let bytes = 0;
for (let i = 0; i < ROUNDS; i++) {
  const start = process.hrtime.bigint();
  bytes = round();
  times.push(Number(process.hrtime.bigint() - start) / 1000);
}
times.sort((a, b) => a - b);
console.log(`${SET.length} drawings a round, ${ROUNDS} rounds: median ${times[ROUNDS >> 1]!.toFixed(1)} µs a round, ${bytes} bytes of SVG`);
for (const line of SET) console.log(`  ${line.padEnd(48)} ${drawingsIn(line)[0]!.svg.length} B`);
