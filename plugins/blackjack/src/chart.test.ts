import { expect, test } from "vitest";
import { strategy } from "./strategy.ts";

/**
 * The published chart (wizardofodds.com, basic strategy for four to eight decks) for this table's rules: dealer looks and stands on soft 17, double after a split,
 * late surrender. A column for each upcard, 2 to ten and ace. H hit, S stand, D double (else hit), d double (else stand),
 * P split, R surrender (else hit).
 */
const CHART: Record<string, string> = {
  "2 3": "HHHHHHHHHH", "2 4": "HHHHHHHHHH", "2 5": "HHHHHHHHHH", "2 6": "HHHHHHHHHH",
  "2 7": "HDDDDHHHHH", "2 8": "DDDDDDDDHH", "2 9": "DDDDDDDDDH",
  "T 2": "HHSSSHHHHH", "T 3": "SSSSSHHHHH", "T 4": "SSSSSHHHHH", "T 5": "SSSSSHHHRH", "T 6": "SSSSSHHRRR",
  "T 7": "SSSSSSSSSS", "T 8": "SSSSSSSSSS", "T 9": "SSSSSSSSSS",
  "A 2": "HHHDDHHHHH", "A 3": "HHHDDHHHHH", "A 4": "HHDDDHHHHH", "A 5": "HHDDDHHHHH", "A 6": "HDDDDHHHHH",
  "A 7": "SddddSSHHH", "A 8": "SSSSSSSSSS", "A 9": "SSSSSSSSSS",
  "2 2": "PPPPPPHHHH", "3 3": "PPPPPPHHHH", "4 4": "HHHPPHHHHH", "5 5": "DDDDDDDDHH", "6 6": "PPPPPHHHHH",
  "7 7": "PPPPPPHHHH", "8 8": "PPPPPPPPPP", "9 9": "PPPPPSPPSS", "T T": "SSSSSSSSSS", "A A": "PPPPPPPPPP",
};
const NAMES: Record<string, string> = { H: "hit", S: "stand", D: "double", d: "double", P: "split", R: "surrender" };

test.each(Object.entries(CHART))("basic strategy with %s is the published chart's", (hand, row) => {
  const cards = hand.split(" ").map((rank, i) => rank + "cd"[i]);
  const found = [..."23456789TA"].map((up) =>
    strategy({ dealer: [up + "h"], hands: [{ cards, bet: 10, done: false, surrendered: false }], action: "" }));
  expect(found).toEqual([...row].map((letter) => [NAMES[letter]]));
});
