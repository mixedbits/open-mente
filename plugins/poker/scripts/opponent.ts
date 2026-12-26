/** Plays the practice opponent against simple players, each deal twice with the cards swapped, to see that it beats them.
 * From plugins/poker: node scripts/opponent.ts <call|random|pot|shove> [seed] [seconds] */
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck } from "../src/equity.ts";
import { legal, netOf, played, type State } from "../src/holdem.ts";
import { decide } from "../src/opponent.ts";

const [player = "call", seed = "1", seconds = "45"] = process.argv.slice(2);
const { next } = randomStream(Number(seed));
const stay = (s: State) => (legal(s)!.call ? "c" : "k");
const raise = (s: State, more: number) => {
  const { raise } = legal(s)!;
  const top = Math.max(...s.paid);
  return raise ? (top ? "r" : "b") + Math.min(raise.max, Math.max(raise.min, top + Math.round(more))) : stay(s);
};
const players: Record<string, (s: State) => string> = {
  call: stay,
  random: (s) => {
    const x = next();
    return legal(s)!.call && x < 0.25 ? "f" : x > 0.7 ? raise(s, s.pot * (0.4 + next())) : stay(s);
  },
  pot: (s) => (s.moves.filter((m) => m.seat === 0 && m.street === s.street && /[br]/.test(m.move)).length < 2 ? raise(s, s.pot + legal(s)!.call) : stay(s)),
  shove: (s) => raise(s, 999),
};
let [deals, sum, squares] = [0, 0, 0];
for (const until = performance.now() + Number(seconds) * 1000; performance.now() < until; deals++) {
  const dealt = sample(next, deck, 9);
  let won = 0;
  for (const cards of [dealt, [...dealt.slice(2, 4), ...dealt.slice(0, 2), ...dealt.slice(4)]]) {
    const log: string[] = [];
    for (;;) {
      const state = played({ isButton: deals % 2 === 0, cards, log })!;
      if (state.end) {
        won -= netOf(state) / 2;
        break;
      }
      log.push(state.toAct === 0 ? players[player]!(state) : decide({ seat: 1, hand: cards.slice(2, 4), state }, next));
    }
  }
  sum += won;
  squares += won ** 2;
}
const mean = sum / deals;
console.log(`${player}: the opponent wins ${mean.toFixed(1)} chips a hand, ± ${Math.sqrt((squares / deals - mean ** 2) / deals).toFixed(1)}, over ${2 * deals} hands.`);
