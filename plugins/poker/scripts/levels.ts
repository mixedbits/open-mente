/** Compare the adaptive and standard opponents on the same ordered deals
 * against predictable public actions. Each row is a fresh practice session.
 * Run from the plugin with node scripts/levels.ts [hands] [seed]. */
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck } from "../src/equity.ts";
import { observe, type Reads } from "../src/levels.ts";
import { decide } from "../src/opponent.ts";
import { handOf, legal, netOf, played, type Deal, type State } from "../src/rules.ts";

const count = Number(process.argv[2] ?? 1000);
const seed = Number(process.argv[3] ?? 24806);
if (!Number.isSafeInteger(count) || count < 2) throw Error("At least two hands required.");
const call = (s: State) => (legal(s)!.call ? "c" : "k");
const patterns: Record<string, (s: State) => string> = {
  calls: call,
  folds: (s) => (s.raises && legal(s)!.call ? "f" : call(s)),
  bets: (s) => {
    const { raise } = legal(s)!;
    if (s.raises || !raise) return call(s);
    const top = Math.max(...s.paid);
    return (top ? "r" : "b") + Math.min(raise.max, Math.max(raise.min, top + s.pot));
  },
};
for (const [pattern, play] of Object.entries(patterns)) {
  const cards = randomStream(seed);
  const rolls = randomStream(seed + 1);
  let reads: Reads | undefined;
  let adaptive = 0,
    standard = 0,
    squares = 0;
  for (let i = 0; i < count; i++) {
    const deal: Deal = { game: "holdem", isButton: i % 2 === 0, cards: sample(cards.next, deck, 9), log: [] };
    const actionSeed = Math.floor(rolls.next() * 2 ** 32);
    function run(learn: boolean) {
      const { next } = randomStream(actionSeed);
      deal.log = [];
      for (;;) {
        const state = played(deal)!;
        if (state.end) {
          if (learn) reads = observe(reads, state.moves);
          return -netOf(state);
        }
        if (state.toAct === 0) deal.log.push(play(state));
        else
          deal.log.push(
            decide({ state, seat: 1, hand: handOf(deal, state, 1), thrown: [] }, next, false, learn ? reads : undefined),
          );
      }
    }
    const a = run(true),
      b = run(false);
    adaptive += a;
    standard += b;
    squares += (a - b) ** 2;
  }
  const gain = (adaptive - standard) / count;
  console.log({
    pattern,
    count,
    seed,
    adaptive: adaptive / count,
    standard: standard / count,
    gain,
    pairedSE: Math.sqrt((squares / count - gain ** 2) / (count - 1)),
  });
}
