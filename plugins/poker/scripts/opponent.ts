/** Plays the practice opponent against simple players, each deal twice with the cards swapped, to see that it beats them.
 * From plugins/poker: node scripts/opponent.ts <call|random|pot|shove> [game] [seed] [seconds] */
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck } from "../src/equity.ts";
import { GAMES, type Game } from "../src/games.ts";
import { decide } from "../src/opponent.ts";
import { toThrow } from "../src/playout.ts";
import { cardsIn, handOf, legal, netOf, played, thrown, type State } from "../src/rules.ts";

const [player = "call", game = "holdem", seed = "1", seconds = "45"] = process.argv.slice(2) as [string?, Game?, string?, string?];
const { dealt: own } = GAMES[game];
const each = game.startsWith("stud") ? 7 : own;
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
let [deals, sum, squares, worst] = [0, 0, 0, 0];
for (const until = performance.now() + Number(seconds) * 1000; performance.now() < until; deals++) {
  const dealt = sample(next, deck, cardsIn(game));
  let won = 0;
  for (const cards of [dealt, [...dealt.slice(each, 2 * each), ...dealt.slice(0, each), ...dealt.slice(2 * each)]]) {
    const log: string[] = [];
    for (;;) {
      const deal = { game, isButton: deals % 2 === 0, cards, log };
      const state = played(deal)!;
      if (state.end) {
        won -= netOf(state) / 2;
        break;
      }
      if (state.toAct === 0) log.push(state.isDraw ? "d" + toThrow(handOf(deal, state, 0), 4 - state.street).join("") : players[player]!(state));
      else {
        const began = performance.now();
        log.push(decide({ seat: 1, hand: handOf(deal, state, 1), thrown: thrown(deal, state, 1), state }, next));
        worst = Math.max(worst, performance.now() - began);
      }
    }
  }
  sum += won;
  squares += won ** 2;
}
const mean = sum / deals;
console.log(`${game}, ${player}: the opponent wins ${mean.toFixed(1)} chips a hand, ± ${Math.sqrt((squares / deals - mean ** 2) / deals).toFixed(1)}, over ${2 * deals} hands. Its slowest move took ${Math.round(worst)} ms.`);
