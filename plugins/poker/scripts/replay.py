"""Generate the public table and the compatible solver matchups with PokerKit."""

from collections import Counter
from itertools import combinations
from json import dumps

from pokerkit import Automation, Card, NoLimitTexasHoldem, StandardHighHand

HERO = "KcQc"
BOARD = ("Ks9d7c", "4h", "2s")
BURNS = ("2c", "3c", "5c")
BETS = (8, 15, 50)
STACK = 75


def replay(opponent):
    state = NoLimitTexasHoldem.create_state(
        (
            Automation.ANTE_POSTING,
            Automation.BLIND_OR_STRADDLE_POSTING,
            Automation.BET_COLLECTION,
            Automation.HOLE_CARDS_SHOWING_OR_MUCKING,
            Automation.HAND_KILLING,
            Automation.CHIPS_PUSHING,
            Automation.CHIPS_PULLING,
        ),
        False, 0, (1, 2), 2, STACK, 2,
    )
    state.deal_hole(opponent)
    state.deal_hole(HERO)
    assert state.actor_index == 1
    state.check_or_call()
    state.check_or_call()
    for index, (board, burn, amount) in enumerate(zip(BOARD, BURNS, BETS)):
        state.burn_card(burn)
        state.deal_board(board)
        assert state.actor_index == 0
        state.complete_bet_or_raise_to(amount)
        if index < len(BOARD) - 1:
            state.check_or_call()
    return state


def produce():
    board = tuple(Card.parse("".join(BOARD)))
    hero = tuple(Card.parse(HERO))
    dead = set(board + hero)
    ranks = ("9", "7")
    value = [
        "".join(pair)
        for rank in ranks
        for pair in combinations([rank + suit for suit in "cdhs"], 2)
    ]
    bluffs = ["A" + suit + "J" + suit for suit in "shdc"]
    hero_rank = StandardHighHand.from_game(hero, board)
    matchups = []
    decisions = Counter()
    for combo in value + bluffs:
        opponent = tuple(Card.parse(combo))
        if dead.intersection(opponent):
            continue
        rank = StandardHighHand.from_game(opponent, board)
        share = 1 if rank > hero_rank else 0 if rank < hero_rank else 0.5
        state = replay(combo)
        assert state.actor_index == 1
        assert state.can_fold() and state.can_check_or_call()
        assert not state.can_complete_bet_or_raise_to()
        public_pot = state.total_pot_amount
        call = state.checking_or_calling_amount
        decisions[(public_pot, call)] += 1
        state.check_or_call()
        assert not state.status
        assert state.stacks[1] == 2 * STACK * (1 - share)
        fold = replay(combo)
        fold.fold()
        assert not fold.status and fold.stacks[1] == BETS[-1]
        matchups.append({"bettor": combo, "defender": HERO, "share": share, "weight": 1})

    assert len(decisions) == 1 and len(matchups) == 10
    public_pot, call = next(iter(decisions))
    assert call == BETS[-1]
    figure = "\n".join([
        'poker "River bluff catcher"',
        f"seat A {STACK} {HERO}",
        f"seat B {STACK}",
        'street pre "A:p1 B:p2 A:c B:k"',
        f'street flop "B:b{BETS[0]} A:c" cards={BOARD[0]}',
        f'street turn "B:b{BETS[1]} A:c" cards={BOARD[1]}',
        f'street river "B:i{BETS[2]}" cards={BOARD[2]}',
    ])
    return {
        "visible": {"figure": figure, "pot": public_pot, "call": call},
        "input": {"pot": public_pot - call, "bet": call, "matchups": matchups},
    }


if __name__ == "__main__":
    print(dumps(produce()))
