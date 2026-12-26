"""Plays random two-player hands of all six games in PokerKit and in the plugin: every choice there is, the pot and who wins must agree.

From plugins/poker, with a PokerKit checkout: PYTHONPATH=/path/to/pokerkit python3 -W ignore scripts/rules.py [hands of each game]
"""
import json
import random
import subprocess
import sys

from pokerkit import (
    Automation, FixedLimitDeuceToSevenLowballTripleDraw, FixedLimitOmahaHoldemHighLowSplitEightOrBetter,
    FixedLimitSevenCardStud, FixedLimitSevenCardStudHighLowSplitEightOrBetter, NoLimitTexasHoldem, PotLimitOmahaHoldem,
)

AUTOMATIONS = (
    Automation.ANTE_POSTING, Automation.BET_COLLECTION, Automation.BLIND_OR_STRADDLE_POSTING, Automation.CARD_BURNING,
    Automation.HOLE_CARDS_SHOWING_OR_MUCKING, Automation.HAND_KILLING, Automation.CHIPS_PUSHING, Automation.CHIPS_PULLING,
    Automation.RUNOUT_COUNT_SELECTION,
)
BLINDS, STUD = (0, (5, 10), 10, 20, 500, 2), (2, 4, 10, 20, 500, 2)
GAMES = {
    "holdem": (NoLimitTexasHoldem, (0, (1, 2), 2, 200, 2), 2),
    "omaha": (PotLimitOmahaHoldem, (0, (1, 2), 2, 200, 2), 4),
    "omaha8": (FixedLimitOmahaHoldemHighLowSplitEightOrBetter, BLINDS, 4),
    "stud": (FixedLimitSevenCardStud, STUD, 7),
    "stud8": (FixedLimitSevenCardStudHighLowSplitEightOrBetter, STUD, 7),
    "27": (FixedLimitDeuceToSevenLowballTripleDraw, BLINDS, 5),
}
rng = random.Random(7)
deck = [r + s for r in "23456789TJQKA" for s in "cdhs"]


def play(game, is_button):
    kind, sizes, own = GAMES[game]
    is_stud = own == 7
    cards = rng.sample(deck, 40 if game == "27" else 2 * own + (0 if is_stud else 5))
    state = kind.create_state(AUTOMATIONS, True, *sizes)
    # PokerKit's second player has the button. Stud has none.
    seats = {1: 0, 0: 1} if is_button and not is_stud else {0: 0, 1: 1}
    down = {seat: list(cards[seat * own:(seat + 1) * own]) for seat in (0, 1)}
    rest = list(cards[2 * own:])
    log, choices = [], []
    while state.status:
        if state.can_deal_board():
            count = 3 if not state.board_cards else 1
            state.deal_board("".join(rest[:count]))
            del rest[:count]
        elif state.can_deal_hole():
            player = state.hole_dealee_index
            seat = seats[player]
            # What replaces a card thrown away comes off the top.
            state.deal_hole((down[seat] or rest).pop(0))
        elif state.can_stand_pat_or_discard():
            player = state.stand_patter_or_discarder_index
            places = sorted(rng.sample(range(5), rng.randint(0, 5)))
            held = list(state.hole_cards[player])
            hand = hands_of[seats[player]]
            thrown = [hand[i] for i in places]
            assert set(hand) == {repr(card) for card in held}
            choices.append([seats[player], None, None, None, state.total_pot_amount])
            state.stand_pat_or_discard("".join(thrown))
            log.append("d" + "".join(str(i + 1) for i in places))
            for i in places:
                hand[i] = stock.pop(0)
        elif state.can_post_bring_in():
            state.post_bring_in()
        else:
            if game == "27" and not log:
                hands_of = {seat: cards[seat * 5:(seat + 1) * 5] for seat in (0, 1)}
                stock = cards[10:]
            call = state.checking_or_calling_amount
            low, high = state.min_completion_betting_or_raising_to_amount, state.max_completion_betting_or_raising_to_amount
            top = max(state.bets)
            choices.append([seats[state.actor_index], call, low, high, state.total_pot_amount])
            move = rng.choice(["c"] * 6 + (["f"] if call else []) + (["r"] * 4 if low is not None else []))
            if move == "f":
                state.fold()
                log.append("f")
            elif move == "c":
                state.check_or_call()
                log.append("c" if call else "k")
            else:
                to = rng.choice([low, high, rng.randint(low, high), min(high, low * 2), min(high, low * 2)])
                state.complete_bet_or_raise_to(to)
                log.append(("r" if top else "b") + str(to))
    net = state.stacks[1 if seats[1] == 0 else 0] - sizes[-2]
    return dict(deal=dict(game=game, isButton=is_button, cards=cards, log=log), choices=choices, net=net)


count = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
hands = [play(game, n % 2 == 0) for game in GAMES for n in range(count)]
subprocess.run(["node", "--input-type=module", "-e", """
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { legal, netOf, played } from "./src/rules.ts";
for (const { deal, choices, net } of JSON.parse(readFileSync(0, "utf8"))) {
  const about = JSON.stringify(deal);
  choices.forEach((choice, i) => {
    const s = played({ ...deal, log: deal.log.slice(0, i) });
    assert(s, about + " " + i);
    const can = legal(s);
    assert.deepEqual([s.toAct, can?.call ?? null, can?.raise?.min ?? null, can?.raise?.max ?? null, s.pot], choice, about + " " + i);
  });
  const s = played(deal);
  assert(s?.end, about);
  assert.equal(netOf(s), net, about);
}
"""], input=json.dumps(hands), text=True, check=True)
for game in GAMES:
    own = [hand for hand in hands if hand["deal"]["game"] == game]
    print(f"{game}: matched PokerKit on {len(own)} hands and {sum(len(h['choices']) for h in own)} decisions, {sum(h['deal']['log'][-1] != 'f' for h in own)} of the hands to a showdown.")
