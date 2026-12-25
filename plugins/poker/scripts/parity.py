"""Compare complete showdowns against the pinned PokerKit checkout."""
import json
import random
import subprocess

from pokerkit.hands import (
    EightOrBetterLowHand, OmahaEightOrBetterLowHand, OmahaHoldemHand,
    StandardHighHand, StandardLowHand,
)

rng = random.Random(127)
deck = [r + s for r in "23456789TJQKA" for s in "cdhs"]
cases = []
for game, size, community, primary, low in [
    ("holdem", 2, 5, StandardHighHand, None),
    ("omaha", 4, 5, OmahaHoldemHand, None),
    ("omaha8", 4, 5, OmahaHoldemHand, OmahaEightOrBetterLowHand),
    ("stud", 7, 0, StandardHighHand, None),
    ("stud8", 7, 0, StandardHighHand, EightOrBetterLowHand),
    ("27", 5, 0, StandardLowHand, None),
]:
    for i in range(100):
        cards = rng.sample(deck, community + size * (2 + i % 3))
        board = "".join(cards[:community])
        hands = ["".join(cards[j:j + size]) for j in range(community, len(cards), size)]
        scores = [[primary.from_game(h, board) for h in hands]]
        if low:
            lows = [low.from_game_or_none(h, board) for h in hands]
            if any(lows):
                scores.append(lows)
        shares = [0.0] * len(hands)
        for row in scores:
            best = max(hand for hand in row if hand is not None)
            for seat, hand in enumerate(row):
                if hand == best:
                    shares[seat] += 1 / len(scores) / row.count(best)
        cases.append([game, ",".join(hands), board, shares])

subprocess.run(["node", "--input-type=module", "-e", """
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { equity } from "./src/equity.ts";
for(const [game,hands,board,shares] of JSON.parse(readFileSync(0,"utf8"))){
  assert.deepEqual(equity(game,hands,board,"").shares,shares,game+" "+hands+" "+board);
}
"""], input=json.dumps(cases), text=True, check=True)
print(f"Matched PokerKit on {len(cases)} showdowns.")
