# Poker for OpenMente

OpenMente writes the lesson. The plugin supplies a table, hand analysis and practice tools for
the lesson writer and tutor. All calculations run locally with practice chips.

## Play poker

**Play poker** on a poker goal's page opens two-player no-limit Texas Hold’em for practice chips. Blinds are 1 and 2, every
hand starts with 200 chips each, and the button changes hands each time. The learner folds, checks, calls, or sets a bet with a
slider or a part of the pot. The hand and the score are kept, and opening the table again goes on with the same hand.

**Take back** returns to the last decision with the same cards; a hand with a decision taken back isn't counted in the score.

**Play from here**, under a recorded Hold’em hand in a lesson or a reply, plays on from the step that is shown. It needs two
players left in the hand, one of them to act, the learner's cards known (the player to act, or else the other), and the seats listed
from the button on. The
opponent's cards and those still to come are dealt anew, so a hand in a lesson can be tried many times. **Return to lesson**
goes back to the same step. It isn't offered in a question.

- **The rules** are in `src/holdem.ts`. `scripts/rules.py` plays random hands in PokerKit and here: whose turn it is, what may be
  bet, the pot and the payout must agree at every step.
- **The opponent** (`src/opponent.ts`) is given its own two cards and what is on the table, nothing else. It weighs the hands the
  learner may hold by how they bet, compares its share of the pot with the price, and bluffs now and then. It is a practice
  partner, not an expert or a solver. `scripts/opponent.ts` plays it against simple players: it beats one that always calls, one
  that moves at random, one that always bets the pot and one that is always all in.
- **The coach** says after each decision what the pot odds were, the learner's share against the hands that fit the opponent's
  betting and against any two cards, and what a call gains or loses on average if nobody bets again. These are estimates. It
  never names a best move, since that depends on all the betting still to come.

The tutor gets the hand as the learner sees it. Cards not yet seen are kept with the table, so that it can go on, and are never
in the words or the picture.

## Replay a recorded hand

```interactive
kind: poker.table
title: Facing a flop bet
game holdem
seat A 100 AsKd
seat B 100
street pre "A:p1 B:p2 A:c B:k"
street flop B:b4 cards=2c7dJh
```

The learner can play, pause, seek, step through the hand or inspect chip balances.
Stack bars compare each seat with the largest stack at the current step. OpenMente remembers the selected step and
passes its visible cards and chip counts to the tutor. The loading picture shows the opening deal.
For a question, stop at the decision. The graded frame shows the final supplied position.
Omit unknown holdings or use `??` per hidden card. Every supplied card is part of the lesson source.

Use two to eight seats in [FigureFactory poker syntax](https://github.com/mixedbits/figure-factory/tree/main/packages/poker).
Give the seat ID, starting stack and optional cards. Use T for ten. The first seat has the button.

| Game | Starting cards | Streets |
| --- | --- | --- |
| `holdem` | 2 | pre, flop, turn, river. Add new board cards with `cards=2c7dJh`. |
| `omaha`, `omaha8` | 4 | Same streets. Use exactly two hole cards and three board cards at showdown. |
| `stud`, `stud8` | 3 | third through seventh. Add cards with `deal="A:4s B:7h"`. |
| `27` | 5 | deal, draw1, draw2, draw3. With `deal="A:24:3h7d B:0"`, A replaces slots 2 and 4 and B stands pat. |

The table tracks chips and validates the recording format. The writer supplies the action order,
returns and awards. A successful replay alone cannot establish that every bet or payout was legal.

## Tools for lessons and tutoring

- `inspect-table` takes a block and a zero-based step. Use -1 for the last position. In the example,
  A has 98 chips and faces 4 into 8. The amount to match is capped by the remaining stack.
- `equity` takes a game, comma-separated hands, a board and dead cards. Use an empty string for
  no board or dead cards. For example, try `omaha8`, `As2dQcJh,KhKs9d9h`, `3c4sKd8cTd` and `""`.
  The first player wins low and the second wins high. Complete deals include the best five cards.
  For Stud supply seven cards per hand, or six and a shared seventh card. In 2–7, mark replacements
  with `??` and list discards as dead. The calculator assumes no further discards or betting.
- `range-equity` takes a Hold’em hero hand, a range of up to twelve weighted opponent combinations,
  a board and dead cards. With `KcQc` against `AsJs@1,AcAd@3` on `Ks9d7c4h2s`, hero wins 25%.
  Supply weights after removing blocked cards. Repeat with different weights to test an assumption.
- `call-ev` takes the contestable pot including the bet, the cost of a closing call and equity as
  a fraction. With 100 in the pot, a 50 call and 0.25 equity, the call loses 12.5 chips on average
  relative to folding. The break-even share is one third.

Showdown equity assumes one pot, uniform unseen cards and fractional splits without rake.
Up to two missing cards are enumerated exactly. Larger spaces use 3,000 repeatable samples per matchup.
These shares describe the specified holdings and runout assumptions. They do not establish GTO play.
The host withholds the analysis tools during guarded questions.

## Optional graded river exercise

```interactive
kind: poker.table
spot: river-call-v1
```

The learner chooses Call or Fold and enters the break-even equity. Under the exercise's equilibrium
assumption, both actions have effectively the same EV. The equity answer must be within 0.1 percentage
point of the exact threshold. In ungraded practice, checking the answer reveals the opponent's modeled
range and a slider and number field for changing bluff frequency. In a graded exercise the frame sends the response to
OpenMente. The host grades it using the worker and reveals the solution after submission.

## Build and try

```sh
pnpm --filter @openmente/plugin-poker build
OPENMENTE_PLUGINS="$PWD/plugins/poker/dist" pnpm dev
```

`pnpm --filter @openmente/plugin-poker test` checks the worker and lesson grammar.
With Chromium installed for Playwright, run `node plugins/poker/scripts/browser.mjs` and
`node plugins/poker/scripts/play.mjs` from the root.

## Reproduce the data

The worker and frame need only the generated TypeScript data and FigureFactory. PokerKit and
MixedBits Poker Solver are offline data sources. The PokerKit adapter replays
every compatible opponent combo, confirms both legal decisions and checks the settlement of each.
The solver generates the ranges and reveals them only after submitting the ungraded attempt.

The source revisions are PokerKit `e1243724d05c2ac9c8f907abc478c6593fc87176` (MIT) and
Poker Solver `41c81d89124e6520b57cf9ca36b87d91c63f7e4d` (Apache-2.0).
From `plugins/poker`, regenerate with a checkout of each repository:

```sh
PYTHONPATH=/path/to/pokerkit python3 scripts/ranks.py
PYTHONPATH=/path/to/pokerkit python3 scripts/parity.py
PYTHONPATH=/path/to/pokerkit node scripts/generate.mjs /path/to/poker-solver
PYTHONPATH=/path/to/pokerkit python3 scripts/rules.py
node scripts/preflop.ts
```

The standalone release includes the exercise data, PokerKit rank tables and license notices, and the
bundled worker and frame. Playing the other five variants is a later roadmap step.
