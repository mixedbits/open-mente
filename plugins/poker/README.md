# Poker for OpenMente

OpenMente writes the lesson. The plugin supplies a table, hand analysis and practice tools for
the lesson writer and tutor. All calculations run locally with practice chips.

## Play poker

**Play poker** on a poker goal's page opens a table for two, for practice chips, with any of the six games below. For Texas Hold’em, **Players** chooses two (default) through six; the other five games stay two-handed. The learner
folds, checks, calls, bets with a slider or a part of the pot where the size is free, and in 2–7 clicks the cards to throw away (they lift above the kept cards and leave when you draw); the table says how many cards the opponent drew.
The hand and the score are kept, and opening the table again goes on with the same hand. Another game comes with the next hand,
or at once if nothing has been done in this one.

| Game | Betting | Start of a hand |
| --- | --- | --- |
| Texas Hold’em | no limit | 200 chips each, blinds 1 and 2 |
| Omaha | pot limit | 200 chips each, blinds 1 and 2 |
| Omaha Hi/Lo | fixed limit, 10 and 20 | 500 chips each, blinds 5 and 10 |
| Seven-Card Stud, and Hi/Lo | fixed limit, 10 and 20 | 500 chips each, antes 2, bring-in 4 |
| 2–7 Triple Draw | fixed limit, 10 and 20 | 500 chips each, blinds 5 and 10 |

Hold’em with three to six players deals the button, small blind and big blind clockwise: the player after the big blind acts first before the flop (the button with three players), and the small blind acts first after it. Two players keep the heads-up game. Every opponent decides from its own cards and the public table, and their cards stay hidden until they show at a showdown. Side pots are paid to the best hand in each, and the button moves one seat each hand. **Players** changes with the next hand, or at once if nothing has been done in this one. A multiway hand stays within the table's forty steps: a bet or raise that would leave too little room for the rest of the hand to be drawn and replayed is not offered (an all-in that ends the betting may still be), the table says when a raise is held back, and opponents check or call instead.

These are the sizes to begin with. **Stakes** changes the blinds or bets (up to 50 times these) and what each starts a hand with
(from a fifth to five times as deep, never less than the usual in fixed limit). They come with the next hand, or at once if nothing has been
done in this one. **New session** there starts the count again.

**Hands** lists the hands played, five to a page, session by session, for as long as the app's data is kept. **Replay** steps through one in the table's
place, with what the coach noted, and the tutor is told which hand it is. The trash can removes a session's hands. A hand played on from a
lesson isn't kept here. The app holds 1,000 records for the plugin, of up to 40 hands each; past that the oldest go.

A card is burned before the flop, the turn and the river, and beside the board the burned cards are shown face down. Chips go into the pot,
cards are dealt one after another, and only what changes moves. Nothing moves for a learner who asks for less motion.

A fixed-limit street has a bet and four raises at most. In games with blinds the button changes hands each time.

**Take back** returns to the last decision with the same cards; a hand with a decision taken back isn't counted in the score.

**Play from here**, under a recorded hand of any of the six games in a lesson or a reply, plays on from the step that is shown. It needs two
players left in the hand (in a hand with more than two players, once all but two have folded), one of them to act, the learner's cards known (the player to act, or else the other), no `pot` row, and the seats
in the order shown, from the button on in the button games (in Stud, the opponent's upcards are kept and hidden cards are dealt anew; in 2–7 it starts from a betting step with the current hands). The
opponent's hidden cards and those still to come are dealt anew, so a hand in a lesson can be tried many times. **Return to lesson**
goes back to the same step. It isn't offered in a question.

### Choose a Hold’em opponent

Open **Opponent** below the table. Changes take effect on the next opponent decision and keep the cards, pot and score.
The setting stays with a saved table. **Stakes → New session** keeps the setting and clears the opponent’s observations.

| Setting | How it plays |
| --- | --- |
| Beginner | Calls more hands, bets smaller and rarely raises. |
| Standard (default) | Samples opening charts and compares the estimated chip value of legal actions after the flop. |
| Adaptive | Learns from your public betting in this session. It tries more profitable bluffs against frequent folds, bluffs less against frequent calls and calls more bluff catchers against frequent bets. |
| GTO study | Ignores session habits. Samples a local solver’s mixed strategy, including bluffs, when a reliable solution is available. |

The other games have Beginner, Standard and Adaptive too, except that Omaha Hi/Lo has no Adaptive. Changing the game clears
the opponent’s observations.

Adaptive keeps aggregate counts of decisions facing a bet and opportunities to open the betting,
separately before and after the flop. It starts with a neutral prior equivalent to 12 opportunities.
When starting the next hand it counts completed hands in this session, including those played on another
setting. Hands with a take-back and moves scripted in a lesson are excluded.

In GTO study, **Opening chart** means a prepared preflop strategy. **Local solver** means a
GTOpen result. **EV fallback** means at least one move in the reply used the Standard strategy,
for example on a timeout, an unsupported lesson or a line too rare to solve reliably.
A reply can include the end of one street and the first bet on the next. The panel also keeps
an aggregate solve history with the plugin: local solves, charts, and fallback reasons by street,
without the cards or hands.

GTO study shares a **4.4-second budget** per opponent response (inside the host’s six-second ask
timeout): per-street caps are preflop 1.35 seconds, flop 4.3, turn 2.1, river 1.5. The prompt tutor’s
`solve-spot` tool gets 1.55 seconds (inside the host’s two-second tool timeout); background analysis
gets 5.1 seconds and the explicit extended flop analysis 110 seconds. These limits live in
`src/solver-limits.ts`. The fixed turn and river spots can be checked with
`pnpm --filter @openmente/plugin-poker check:solver` from the repository root (it requires the native
engine and fails on a fallback).

GTO study approximates equilibrium in a restricted game. It has a few bet sizes, usually checks
down the river in flop solves and estimates both players’ ranges from public actions for turn and
river solves. Its strategy can differ from deeper tutor analysis. Playing against it cannot
certify that a move is optimal in unrestricted no-limit Hold’em. With three to six players, GTO
study is unavailable and the setting returns to Standard; the other opponent settings use a quick
equity estimate against the field.

### How practice works

- **The rules** are in `src/rules.ts`. `scripts/rules.py` plays random hands of each game in PokerKit and here: whose turn it is, what may be
  bet, the pot and the payout must agree at every step.
- **The opponent** (`src/opponent.ts`) sees its own cards and the public table. In Hold’em with three to
  six players, every opponent uses a faster equity estimate against the other hands still in (`src/multi.ts`)
  for the chosen setting; the heads-up charts, one-bet model and solver are not used. In heads-up Hold’em,
  **Standard** plays by default, including when continuing a lesson. Before the flop it
  samples GTOpen strategies at 20, 50, 100, 200 and 500 big blinds, adjusts bet sizes and uses pot odds
  for unusual lines. After the flop it estimates the value of checking, calling, folding and betting against
  hands consistent with the learner’s play. It models one more bet, so its decisions can differ from
  the tutor’s deeper analysis. See the [paired match and assumptions](engine/MATCH.md).
  In Omaha, Stud, Stud Hi/Lo and 2–7 it plays the rest of the hand out before each move (`src/ahead.ts`): it deals
  400 ways the cards may lie, among hands that fit the learner’s play, and plays the betting of each to the
  end several times, both players betting, folding and drawing in a plain way. A move is worth what it earns
  over all of them, so a draw counts what it is paid when it comes in, a weak starting hand what the later
  streets cost it, and a bluff the pots it takes. In 2–7 it goes by how many cards each player drew.
  Omaha Hi/Lo keeps the first opponent, which goes by its share and the price (`src/playout.ts`) and bluffs now and
  then: looking ahead did no better there.
  **Beginner** calls often in every game, **Adaptive** goes by the learner’s bets and folds in that game (not in
  Omaha Hi/Lo), and GTO study is for Hold’em only. See the [matches](engine/MATCH.md#the-other-five-games). `scripts/opponent.ts`
  tests play against simple strategies.
- **The coach** says after each decision what the pot odds were, the learner's share against the hands that fit the opponent's
  betting and against any hand, and what a call gains or loses on average if nobody bets again. In Omaha, Stud, Stud Hi/Lo and 2–7 it adds what
  a call is worth with the bets to come, estimated as the opponent does. With three to six players the
  share is against the other hands still in, taken as uniform unknown hands, and only shown cards are named. These are
  estimates. It never names a best move, since that depends on all the betting still to come.

The tutor gets the hand as the learner sees it. Cards not yet seen are kept with the table, so that it can go on, and are never
in the words or the picture.

## Build a hand

**Build a hand**, beside Stakes and Hands, sets up a hand the learner saw, on TV for example: Texas Hold’em, Omaha,
Omaha Hi/Lo, Seven-Card Stud, Seven-Card Stud Hi/Lo or 2–7 Triple Draw, with two to nine players (two to eight in Stud
and 2–7) listed from the button on—or in seat order in Stud—their stacks, and the cards that were seen. In Stud the
three starting cards are two down and then the up card, with `??` for a down card not seen. Then each move is tapped in
at the table: the board cards as they come, each Stud player’s next card (with `??` for one not seen), or each 2–7
player’s discards and replacements. Only what the rules allow is offered: whose turn it is, the least and the most
that may be bet, side pots and split pots are worked out (`src/build.ts`). In Stud the lowest upcard brings it in and
the best showing hand opens each later street; when an unknown upcard hides who opens, the table asks. When a hand is
shown down without its cards known, the table asks for them—only the cards still unknown—and if nobody showed, for
who won.

**Go over it** steps through the finished hand, and the tutor is told the step shown. **Play from here** works as under a lesson's hand.
The hand is kept after every move, so one that isn't finished can be gone on with, and a finished one changed. The table draws eight
players and forty steps: in Hold’em and Omaha, antes are shown in the pot and players without a bet are left out if there are more; in Stud and 2–7, a long hand shows the shared antes as one action with an `ante` row, keeps the original starting stacks, leaves out players who only folded, and leaves out streets that were only checks. A move that makes the hand too long is still refused.
No hands come with the plugin.

`node plugins/poker/scripts/recorded.ts <phh-dataset>/data/pluribus` checks the rules against 10,000 published six-player hands
([phh-dataset](https://github.com/uoftcprg/phh-dataset), MIT): each must end with the chips recorded.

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

Every table shows its burned cards face down, and the row `burn false` hides them. `pot 40` starts with chips already in the pot, so
that a spot can begin on its own street with the whole board, without the streets before it:

```interactive
kind: poker.table
pot 40
seat A 80 AsKd
seat B 80
street turn B:b20 cards=2c7dJhQs
```

A hand from the practice table has a code of about 40 tokens. The tutor is told the open hand's block each turn, and a finished hand's code in the history; a table is drawn from it alone,
so the hand isn't written out again (`src/code.ts`). It shows the opponent's cards only if the hand did:

```interactive
kind: poker.table
hand: holdem;200;AsKd;-;/Yp1.Op2.Yr6.Oc;QsJs3d/Ob8.Yf.Ou8.Ow12
```

**The tutor points.** With a table open, the tutor writes the same rows with a `mark:` row naming up to 12
seats, visible cards or `pot` (for a practice hand, the block it is told of). The rings light up on the
learner's own table; **Show table** shows the reply's table instead. A marked table with no open match shows
its own rings. For example, `hand: holdem;200;AsKd;-;/Yp1.Op2` and `mark: You As pot` circles that seat,
card and the pot.

## Tools for lessons and tutoring

- `inspect-table` takes a block and a zero-based step. Use -1 for the last position. In the example,
  A has 98 chips and faces 4 into 8. The amount to match is capped by the remaining stack.
- `decision` adds visible made hands at a step. For three- to eight-seat Hold’em after the flop it
  also reports the seat to act, pot odds and a labelled estimate of the actor’s equity and call EV.
  Known cards—including supplied folded cards and one visible card of a hidden hand—are removed
  from the deck; a partially known hidden hand keeps its known card. Hidden opponents are sampled
  from ranges weighted only by their public betting, replayed with the pot, sizes, raise count and
  all-in actions. When every live hand is visible and the board needs at most two cards, the share
  is exact over runouts; otherwise it is a seeded estimate reporting completed weighted trials and
  the uniform-hand baseline count. Main and side pots are split by total contribution in each
  runout: `multiway.pots` lists each actor-eligible pot’s size, eligible seats and actor equity.
  Call price and EV count only pots the actor can win, so a short all-in call cannot win the rest
  of a larger bet; `estimatedEquity` is expected return over the total final actor-eligible pot,
  break-even is the share of that total needed, and EV is equity × contestable pot − call. It
  never uses hidden cards or future showdown cards, and it is not a GTO solution or an optimal
  action. Uncalled returns are non-betting actions; with all opponents all-in, a last player who
  owes nothing has nothing to decide. If the actor’s cards are hidden, only the public price is
  given; preflop multiway spots and other games are refused in `multiway.reason`. Tutor facts for
  a multiway table use its visible postflop step (a complete replay uses its first public postflop
  step), never future streets or showdown reveals.
- `equity` takes a game, comma-separated hands, a board and dead cards. Use an empty string for
  no board or dead cards. For example, try `omaha8`, `As2dQcJh,KhKs9d9h`, `3c4sKd8cTd` and `""`.
  The first player wins low and the second wins high. Complete deals include the best five cards.
  For Stud supply seven cards per hand, or six and a shared seventh card. In 2–7, mark replacements
  with `??` and list discards as dead. It handles two to eight Hold’em hands, so `????` is an
  unknown two-card hand; multiway shares are labelled estimates, not GTO solutions. The calculator
  assumes no further discards or betting and never reveals unknown cards.
- `range-equity` takes a Hold’em hero hand, a range of up to twelve weighted opponent combinations,
  a board and dead cards. With `KcQc` against `AsJs@1,AcAd@3` on `Ks9d7c4h2s`, hero wins 25%.
  Supply weights after removing blocked cards. Repeat with different weights to test an assumption.
- `call-ev` takes the contestable pot including the bet, the cost of a closing call and equity as
  a fraction. With 100 in the pot, a 50 call and 0.25 equity, the call loses 12.5 chips on average
  relative to folding. The break-even share is one third.

Showdown equity assumes one pot, uniform unseen cards and fractional splits without rake.
Up to two missing cards are enumerated exactly. Larger spaces use 3,000 repeatable samples per matchup.
These shares describe the specified holdings and runout assumptions. They do not establish GTO play.
Multiway Hold’em shares use the same pot and runout assumptions and are estimates, never solver output.
The host withholds the analysis tools during guarded questions.

## The solver

The plugin has a solver for Hold’em between two players ([`engine/`](engine/README.md)), for Macs with Apple silicon, Linux and Windows, asked through `src/solver.ts`. The tutor uses its results. Practice and prepared tutor results still work without a native executable. GTO study uses its charts and marks any fallback; it is unavailable with more than two players. `pnpm --filter @openmente/plugin-poker check:solver` runs six fixed turn and river spots and fails unless all six get a native answer within the time limit.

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
With Chromium installed for Playwright, run `node plugins/poker/scripts/browser.mjs`,
`node plugins/poker/scripts/play.mjs`, `node plugins/poker/scripts/builder.mjs` and
`node plugins/poker/scripts/point.mjs` from the root.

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
bundled worker and frame. Hold’em practice supports two to six players (`src/multi.ts` for three to six);
the other games stay heads-up, and the solver remains heads-up only. A three- to six-player practice
hand's code starts `holdem3` to `holdem6` and keeps its seat order, with `Y` for You and `A` to `E` for
Opp1 to Opp5.

### Check a decision

Call `decision` with the same block and step as `inspect-table`. It reports visible hand
categories and, for standard heads-up Hold’em from the blinds, replays the bets before
giving the actor and legal sizes. A raise is the total on this street. Break-even share
assumes no further betting or rake. For three- to eight-seat Hold’em after the flop it
adds the multiway facts and labelled estimates described in the tools section, and refuses
other games or preflop multiway spots there. If actions are absent, do not infer a
recommendation. Practice uses the same local rules, verified offline against PokerKit.

To check a claim, put a separate line such as `Pot: 8`, `To match A: 4` or
`Hand A: High card` after the fenced table. Each refers to its last frame.
Free-form prose and strategic opinions are outside this check.

### Graded hands

The topics **poker call cost**, **poker hand rankings** and **omaha hi lo split pots**
each have four exercises. Enter a whole chip count or A, B or Tie. Only the worker
loads solutions. Regenerate them offline with PokerKit using
`python3 scripts/questions.py`. Keep old keys and their answers stable for saved work.

### Solve a spot

For heads-up Hold’em played from standard blinds, `solve-spot` accepts a table block
and a zero-based step (−1 for the last). The player to act needs two known cards.
Only those cards, the board so far, effective stacks, blinds and earlier actions go
to GTOpen. Other hands are inferred from play, even if their cards are face up.

Practice and hand building also work in the background. The tutor can explain the
reported mix, chip EV relative to folding and assumptions. A rare line weakens the
range estimate. The fast flop model checks down the river. If there is no reliable
answer in time, stick to verifiable facts such as the price of a call. Multiway
starts, antes and positions without a betting history are outside this model.
Run `CHECK_SOLVER=1 node plugins/poker/scripts/play.mjs` from the repository root
to verify a real background answer on a supported computer. Without `CHECK_SOLVER`, the
browser check requires the native answer whenever the engine binary and cache for that computer
are present; set `CHECK_SOLVER=0` to allow a fallback even when the engine is present.

Practice responses share a 4.4-second budget (preflop 1.35 s, flop 4.3 s, turn 2.1 s, river 1.5 s),
inside the host's six-second ask timeout. The prompt tutor's `solve-spot` tool gets 1.55 seconds
(inside the host's two-second tool timeout); background analysis gets 5.1 seconds and the explicit
extended flop solve 110 seconds. The constants live in `src/solver-limits.ts` and their bounds are
tested. `pnpm --filter @openmente/plugin-poker check:solver` from the repository root runs six
fixed turn and river spots and fails if the native engine is missing, falls back, or misses the
response budget.

### Include river bets

In standalone Hold’em practice or while building a two-player hand, choose
**Include river bets** on the flop, before the first raise. The acting seat’s
cards must be known. The plugin checks prepared results first. On another board
it can use several GB of memory and up to two minutes. Only one extended
calculation runs at a time. Playing on discards the reply. If the solver cannot
meet the accuracy threshold, it gives no recommendation.

This requires an app with `openmente.analyze` and an available native solver
for unprepared positions. The fast background and tutor time limits are unchanged.

### Multi-player preflop practice

Build a Hold’em hand with three to nine players, each starting with 100 big
blinds, half a blind in the small blind and no antes. Give the acting seat
its cards. Ask the tutor about an unopened pot or a single raise to 2.5 big
blinds with no callers. It can compare the precomputed frequencies and chip
values for that position. The chart assumes no limps and only one re-raise
size (7.5 big blinds). Other sizes and incomplete information are left
unpriced. The solver and its verified action hints remain heads-up only.
After the flop in three- to eight-player Hold’em, `decision` instead gives
labelled public-play estimates as described above; they do not imply GTO
optimality.
