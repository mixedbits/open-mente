/** Paired deals for PKR6c. Run with node scripts/match.ts [pairs] [seed] [offset] [game]: Hold'em, or omaha, stud, stud8, 27.
 * Each side takes each seat on the very same deal. Both see only public play and their own hole cards. */
import { createHash } from "node:crypto";
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck } from "../src/equity.ts";
import { decide, classic } from "../src/opponent.ts";
import { GAMES, type Game } from "../src/games.ts";
import { cardsIn, handOf, netOf, played, thrown, type Deal } from "../src/rules.ts";

const pairs = Number(process.argv[2] ?? 1000);
const seed = Number(process.argv[3] ?? 2026);
if (!Number.isSafeInteger(pairs) || pairs < 2) throw Error("At least two pairs are required.");
const game = (process.argv[5] ?? "holdem") as Game;
if (!Object.hasOwn(GAMES, game)) throw Error("Unknown game.");
const deals = randomStream(seed);
const tried = [0, 0, 0, 0, 0];
const start = Number(process.argv[4] ?? 0);
if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(start + pairs)) throw Error("Invalid pair offset.");
for (let i = 0; i < start; i++) sample(deals.next, deck, cardsIn(game));
let sum = 0,
  squares = 0;
for (let i = 1; i <= pairs; i++) {
  const cards = sample(deals.next, deck, cardsIn(game));
  let won = 0;
  for (const hero of [0, 1] as const) {
    const deal: Deal = { game, isButton: true, cards, log: [] };
    // Adjacent seeds would give the seats almost identical opening rolls.
    const random = [0, 1].map((seat) =>
      randomStream(
        createHash("sha256")
          .update(`${seed}/${i + start}/${seat}`)
          .digest()
          .readUInt32LE(0),
      ),
    );
    for (;;) {
      const state = played(deal);
      if (!state) throw Error("Illegal move " + deal.log.join(" "));
      if (state.end) {
        const net = (hero ? -1 : 1) * netOf(state);
        won += net / 2;
        break;
      }
      const seat = state.toAct!,
        hand = handOf(deal, state, seat),
        { next } = random[seat]!;
      if (seat === hero) tried[state.street]!++;
      const choose = seat === hero ? decide : classic;
      deal.log.push(choose({ seat, hand, state, thrown: thrown(deal, state, seat) }, next, state.raises > 3));
    }
  }
  sum += won;
  squares += won * won;
  if (i % 10 === 0 || i === pairs)
    console.log(
      JSON.stringify({
        hands: i * 2,
        seed,
        chipsPerHand: sum / i,
        standardError: Math.sqrt(Math.max(0, squares / i - (sum / i) ** 2) / (i - 1)),
        tried,
        sum,
        squares,
        start,
      }),
    );
}
