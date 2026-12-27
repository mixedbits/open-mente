"""Regenerate src/questions.json offline with PokerKit. Keep published keys stable."""
from json import dumps
from pathlib import Path

from pokerkit import (Automation, NoLimitTexasHoldem, OmahaEightOrBetterLowHand,
                      OmahaHoldemHand, StandardHighHand)

rows = []


def add(key, topic, block, answer, solution):
    rows.append(dict(key=key, topic=topic, block="kind: poker.table\n" + block,
                     answer=str(answer), solution=solution))


for amount in (6, 10, 18, 32):
    hand = NoLimitTexasHoldem.create_state(
        (Automation.ANTE_POSTING, Automation.BLIND_OR_STRADDLE_POSTING),
        False, 0, (1, 2), 2, 100, 2)
    hand.deal_hole("AcAd")
    hand.deal_hole("JsJh")
    hand.complete_bet_or_raise_to(amount)
    cost = hand.checking_or_calling_amount
    add(f"price-v1-{amount}", "poker call cost",
        f'seat A 100 JsJh\nseat B 100\nstreet pre "A:p1 B:p2 A:r{amount}"',
        cost, f"B already posted 2. Matching {amount} costs another {cost} chips.")


def share(a, b):
    return 1 if a > b else 0 if b > a else 0.5


for a, b, board in [("AsKd", "QcQh", "Ac9h8d7s2c"), ("Ts9s", "AhAd", "As8s2s2c4d"),
                    ("QsJd", "3h3d", "AsKsTh4c2h"), ("AcAh", "7c8c", "TsJsQsKsAs")]:
    x, y = [StandardHighHand.from_game(cards, board) for cards in (a, b)]
    winner = ("B", "Tie", "A")[int(share(x, y) * 2)]
    add("winner-v1-" + a, "poker hand rankings",
        f"pot 40\nseat A 100 {a}\nseat B 100 {b}\nstreet river cards={board}",
        winner, f"A has {x}. B has {y}. " + ("The best five tie." if x == y else winner + " wins."))

board = "2c3d7hKsKh"
for a, b, pot in [("As4dQsJc", "KcKdAd4c", 80), ("KcKdAd4c", "As4dQsJc", 120),
                  ("As4dQsJc", "KcKd5s6c", 64), ("As4dKcKd", "Ah5hQsJc", 100)]:
    high, low = [share(rank.from_game(a, board), rank.from_game(b, board))
                 for rank in (OmahaHoldemHand, OmahaEightOrBetterLowHand)]
    hi, lo = int(high * pot / 2), int(low * pot / 2)
    add(f"split-v1-{pot}", "omaha hi lo split pots",
        f"game omaha8\npot {pot}\nseat A 100 {a}\nseat B 100 {b}\nstreet river cards={board}",
        hi + lo, f"Each half is {pot // 2} chips. A receives {hi} for high and {lo} for low, for {hi + lo} chips.")

(Path(__file__).resolve().parents[1] / "src/questions.json").write_text(dumps(rows, indent=2) + "\n")
