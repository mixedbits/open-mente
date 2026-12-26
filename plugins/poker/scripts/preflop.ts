/** Writes src/preflop.json: how often each starting hand wins against any two cards. From plugins/poker: node scripts/preflop.ts */
import { writeFileSync } from "node:fs";
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { deck } from "../src/equity.ts";
import { rankOf } from "../src/rules.ts";

const { next } = randomStream(52);
const ranks = "23456789TJQKA";
const table: Record<string, number> = {};
for (const high of ranks)
  for (const low of ranks.slice(0, ranks.indexOf(high) + 1))
    for (const kind of high === low ? [""] : ["s", "o"]) {
      const own = [high + "c", low + (kind === "s" ? "c" : "d")];
      const rest = deck.filter((card) => !own.includes(card));
      let won = 0;
      const deals = 20000;
      for (let i = 0; i < deals; i++) {
        const cards = sample(next, rest, 7);
        const [mine, theirs] = [own, cards.slice(5)].map((hand) => rankOf("holdem", hand, cards.slice(0, 5)).best) as [number, number];
        won += mine > theirs ? 1 : mine === theirs ? 0.5 : 0;
      }
      table[high + low + kind] = Number((won / deals).toFixed(3));
    }
writeFileSync("src/preflop.json", JSON.stringify(table) + "\n");
