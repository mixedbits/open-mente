"""Plays random heads-up hands in PokerKit and in the plugin: every choice there is, the pot and who wins must agree.

From plugins/poker, with a PokerKit checkout: PYTHONPATH=/path/to/pokerkit python3 scripts/rules.py [hands]
"""
import json
import random
import subprocess
import sys

from pokerkit import Automation, NoLimitTexasHoldem

rng = random.Random(7)
deck = [r + s for r in "23456789TJQKA" for s in "cdhs"]
hands = []
for n in range(int(sys.argv[1]) if len(sys.argv) > 1 else 3000):
    cards = rng.sample(deck, 9)
    is_button = n % 2 == 0
    state = NoLimitTexasHoldem.create_state(
        (
            Automation.ANTE_POSTING, Automation.BET_COLLECTION, Automation.BLIND_OR_STRADDLE_POSTING,
            Automation.CARD_BURNING, Automation.HOLE_CARDS_SHOWING_OR_MUCKING, Automation.HAND_KILLING,
            Automation.CHIPS_PUSHING, Automation.CHIPS_PULLING, Automation.RUNOUT_COUNT_SELECTION,
        ),
        True, 0, (1, 2), 2, 200, 2,
    )
    # PokerKit's second player has the button.
    seats = {1: 0, 0: 1} if is_button else {0: 0, 1: 1}
    for player in (0, 1):
        at = 2 * seats[player]
        state.deal_hole("".join(cards[at:at + 2]))
    log, choices = [], []
    dealt = 0
    while state.status:
        if state.can_deal_board():
            count = 3 if dealt == 0 else 1
            state.deal_board("".join(cards[4 + dealt:4 + dealt + count]))
            dealt += count
            continue
        call = state.checking_or_calling_amount
        low, high = state.min_completion_betting_or_raising_to_amount, state.max_completion_betting_or_raising_to_amount
        top = max(state.bets)
        choices.append([seats[state.actor_index], call, low, high, state.total_pot_amount])
        kinds = ["c"] * 5 + (["f"] if call else []) + (["r"] * 3 if low is not None else [])
        kind = rng.choice(kinds)
        if kind == "f":
            state.fold()
            log.append("f")
        elif kind == "c":
            state.check_or_call()
            log.append("c" if call else "k")
        else:
            to = rng.choice([low, high, rng.randint(low, high), min(high, low * 2), min(high, low * 2)])
            state.complete_bet_or_raise_to(to)
            log.append(("r" if top else "b") + str(to))
    net = state.stacks[1 if is_button else 0] - 200
    hands.append(dict(deal=dict(isButton=is_button, cards=cards, log=log), choices=choices, net=net))

subprocess.run(["node", "--input-type=module", "-e", """
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { legal, netOf, played } from "./src/holdem.ts";
for (const { deal, choices, net } of JSON.parse(readFileSync(0, "utf8"))) {
  const about = JSON.stringify(deal);
  choices.forEach((choice, i) => {
    const s = played({ ...deal, log: deal.log.slice(0, i) });
    const can = legal(s);
    assert.deepEqual([s.toAct, can.call, can.raise?.min ?? null, can.raise?.max ?? null, s.pot], choice, about + " " + i);
  });
  const s = played(deal);
  assert(s.end, about);
  assert.equal(netOf(s), net, about);
}
"""], input=json.dumps(hands), text=True, check=True)
print(f"Matched PokerKit on {len(hands)} hands and {sum(len(h['choices']) for h in hands)} decisions, {sum(h['deal']['log'][-1] != 'f' for h in hands)} of them to a showdown.")
