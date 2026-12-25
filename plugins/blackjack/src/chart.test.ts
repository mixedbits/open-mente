import { expect, test } from "vitest";
import { squareOf } from "./visuals.ts";
import { chart, strategy } from "./strategy.ts";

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

test("the chart a learner opens is the published one, and every kind of hand has its square in it", () => {
  const published = (hand: string) => [...CHART[hand]!].map((letter) => (letter === "d" ? "Ds" : letter));
  const rows = Object.fromEntries(chart().map(({ row, moves }) => [row, moves]));
  for (const [hand, name] of [["2 6", "hard 8"], ["2 9", "hard 11"], ["T 6", "hard 16"], ["T 7", "hard 17"], ["A 2", "soft 13"], ["A 7", "soft 18"], ["A 9", "soft 20"]])
    expect(rows[name!], name).toEqual(published(hand!));
  for (const rank of "23456789TA") expect(rows[rank + "," + rank]).toEqual(published(rank + " " + rank));
  expect(squareOf("hard 16+ v T")).toBe("hard 16 v T");
  expect(squareOf("hard 20 v 2")).toBe("hard 17 v 2");
  expect(squareOf("hard 5 v A")).toBe("hard 8 v A");
  expect(squareOf("8,8 v 6")).toBe("8,8 v 6");
});
