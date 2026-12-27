/** Compare the adaptive and standard opponents on the same ordered deals.
 * Each block is a fresh practice session; blocks vary the deals. Run from the plugin:
 * `node scripts/levels.ts [handsPerBlock] [seed] [blocks]`. */
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck } from "../src/equity.ts";
import { observe, type Reads } from "../src/levels.ts";
import { decide } from "../src/opponent.ts";
import { handOf, legal, netOf, played, type Deal, type State } from "../src/rules.ts";

const hands = Number(process.argv[2] ?? 200);
const seed = Number(process.argv[3] ?? 24806);
const blocks = Number(process.argv[4] ?? 3);
if (!Number.isSafeInteger(hands) || hands < 2 || !Number.isSafeInteger(seed) || !Number.isSafeInteger(blocks) || blocks < 1)
  throw Error("Use at least two hands per block, one block, and a whole-number seed.");

const call = (s: State) => (legal(s)!.call ? "c" : "k");
type Scripted = (s: State, hand: string[], next: () => number) => string;
const patterns: Record<string, Scripted> = {
  calls: (s) => call(s),
  folds: (s) => (s.raises && legal(s)!.call ? "f" : call(s)),
  bets: (s) => {
    const { raise } = legal(s)!;
    if (s.raises || !raise) return call(s);
    const top = Math.max(...s.paid);
    return (top ? "r" : "b") + Math.min(raise.max, Math.max(raise.min, top + s.pot));
  },
  // The same postflop value model as Standard, without Adaptive's reads.
  standard: (s, hand, next) => decide({ state: s, seat: 0, hand, thrown: [] }, next, false),
};
const checkpoints = [...new Set([0.25, 0.5, 1].map((part) => Math.max(1, Math.round(hands * part))))];
const mean = (xs: readonly number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
/** Two-sided 95% Student t critical values for 1..30 degrees of freedom. */
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
const interval = (estimate: number, se: number | null, df: number | null) =>
  se === null ? null : [estimate - (df === null ? 1.96 : T95[Math.min(Math.max(df, 1), 30) - 1]!) * se, estimate + (df === null ? 1.96 : T95[Math.min(Math.max(df, 1), 30) - 1]!) * se];

for (const [pattern, play] of Object.entries(patterns)) {
  const blockRows: { seed: number; adaptive: number; standard: number; gain: number; pairedSE: number; prefixes: number[] }[] = [];
  let sumDiff = 0,
    squares = 0;
  for (let block = 0; block < blocks; block++) {
    const blockSeed = seed + block * 1009;
    const cards = randomStream(blockSeed);
    const rolls = randomStream(blockSeed + 1);
    let reads: Reads | undefined;
    let adaptive = 0,
      standard = 0;
    let blockSquares = 0;
    let cumulative = 0;
    const prefixSums = checkpoints.map(() => 0);
    let checkpoint = 0;
    for (let i = 0; i < hands; i++) {
      const deal: Deal = { game: "holdem", isButton: i % 2 === 0, cards: sample(cards.next, deck, 9), log: [] };
      const actionSeed = Math.floor(rolls.next() * 2 ** 32);
      function run(learn: boolean) {
        const scriptRandom = randomStream(actionSeed);
        const opponentRandom = randomStream((actionSeed ^ 0x9e3779b9) >>> 0);
        deal.log = [];
        for (;;) {
          const state = played(deal)!;
          if (state.end) {
            if (learn) reads = observe(reads, state.moves);
            return -netOf(state);
          }
          if (state.toAct === 0) deal.log.push(play(state, handOf(deal, state, 0), scriptRandom.next));
          else
            deal.log.push(
              decide({ state, seat: 1, hand: handOf(deal, state, 1), thrown: [] }, opponentRandom.next, false, learn ? reads : undefined),
            );
        }
      }
      const a = run(true),
        b = run(false);
      const diff = a - b;
      adaptive += a;
      standard += b;
      blockSquares += diff * diff;
      cumulative += diff;
      while (checkpoint < checkpoints.length && i + 1 === checkpoints[checkpoint]) prefixSums[checkpoint++] = cumulative;
    }
    const gain = (adaptive - standard) / hands;
    const pairedSE = Math.sqrt((blockSquares / hands - gain * gain) / (hands - 1));
    blockRows.push({
      seed: blockSeed,
      adaptive: adaptive / hands,
      standard: standard / hands,
      gain,
      pairedSE,
      prefixes: prefixSums.map((sum, i) => sum / checkpoints[i]!),
    });
    sumDiff += adaptive - standard;
    squares += blockSquares;
  }
  const totalHands = hands * blocks;
  const gain = sumDiff / totalHands;
  const pairedSE = Math.sqrt((squares / totalHands - gain * gain) / (totalHands - 1));
  const runSE = blocks > 1 ? Math.sqrt(mean(blockRows.map((row) => (row.gain - gain) ** 2)) / (blocks - 1)) : null;
  console.log(JSON.stringify({
    pattern,
    hands,
    blocks,
    totalHands,
    adaptive: mean(blockRows.map((row) => row.adaptive)),
    standard: mean(blockRows.map((row) => row.standard)),
    gain,
    pairedSE,
    runSE,
    ci95: runSE === null ? interval(gain, pairedSE, null) : interval(gain, runSE, blocks - 1),
    runs: blockRows.map(({ seed: blockSeed, adaptive, standard, gain: blockGain, pairedSE: blockSE }) => ({
      seed: blockSeed,
      adaptive,
      standard,
      gain: blockGain,
      pairedSE: blockSE,
    })),
    learning: checkpoints.map((at, i) => {
      const values = blockRows.map((row) => row.prefixes[i]!);
      const curve = mean(values);
      const curveSE = blocks > 1 ? Math.sqrt(mean(values.map((value) => (value - curve) ** 2)) / (blocks - 1)) : null;
      return { hands: at, gain: curve, ci95: interval(curve, curveSE, blocks > 1 ? blocks - 1 : null) };
    }),
  }, null, 2));
}
