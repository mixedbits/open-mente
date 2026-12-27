/** Paired deals for PKR6c. Run with node scripts/match.ts [pairs] [seed].
 * Each side takes each seat on the very same deal. Only the challenger sees solver output. */
import { createHash } from "node:crypto";
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck } from "../src/equity.ts";
import { decide } from "../src/opponent.ts";
import { handOf, legal, netOf, played, type Deal, type State } from "../src/rules.ts";
import { hasSolver, solve } from "../src/solver.ts";

const pairs = Number(process.argv[2] ?? 1000);
const seed = Number(process.argv[3] ?? 2026);
if (!hasSolver() || !Number.isSafeInteger(pairs) || pairs < 2)
  throw Error("A local solver and at least two pairs are required.");
const deals = randomStream(seed);
const tried = [0, 0, 0, 0],
  used = [0, 0, 0, 0];
async function challenge(s: State, hand: string[], next: () => number) {
  if (s.street === 1) return;
  tried[s.street]!++;
  const moves = Array.from({ length: s.street + 1 }, (_, i) => s.moves.filter((m) => m.street === i).map((m) => m.move));
  const result = await solve(
    { small: 1, big: 2, stack: 200, hand: hand.join(""), board: s.board, moves },
    s.street ? 4700 : 1400,
  );
  if (!result || result.rare < 0.1) return;
  let roll = next();
  for (const { move, often } of result.moves) {
    if ((roll -= often) >= 0) continue;
    const can = legal(s)!;
    if (
      !(
        (can.call ? ["c", "f"] : ["k"]).includes(move) ||
        (can.raise &&
          move.startsWith(Math.max(...s.paid) ? "r" : "b") &&
          Number(move.slice(1)) >= can.raise.min &&
          Number(move.slice(1)) <= can.raise.max)
      )
    )
      return;
    used[s.street]!++;
    return move;
  }
}

let sum = 0,
  squares = 0;
for (let i = 1; i <= pairs; i++) {
  const cards = sample(deals.next, deck, 9);
  let won = 0;
  for (const hero of [0, 1] as const) {
    const deal: Deal = { game: "holdem", isButton: true, cards, log: [] };
    // Adjacent seeds would give the seats almost identical opening rolls.
    const random = [0, 1].map(seat => randomStream(createHash("sha256").update(`${seed}/${i}/${seat}`).digest().readUInt32LE(0)));
    for (;;) {
      const state = played(deal);
      if (!state) throw Error("Illegal move " + deal.log.join(" "));
      if (state.end) {
        won += ((hero ? -1 : 1) * netOf(state)) / 2;
        break;
      }
      const seat = state.toAct!,
        hand = handOf(deal, state, seat),
        { next } = random[seat]!;
      const move = seat === hero ? await challenge(state, hand, next) : undefined;
      deal.log.push(move ?? decide({ seat, hand, state, thrown: [] }, next));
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
        used,
      }),
    );
}
