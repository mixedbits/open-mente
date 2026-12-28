# The Hold’em practice opponent

The Standard opponent beat the previous practice policy by **12,018 chips in
12,000 hands** at 100 big blinds with blinds of 1 and 2. Its mean gain of
1.0015 chips per hand exceeded the switch criterion of twice the paired
standard error (0.2526). The approximate 95% interval is +0.51 to +1.50
chips per hand. This measures play against one opponent at one depth.
It does not establish equilibrium play or a win rate against people.

## Reproduce the comparison

From `plugins/poker`, run `node scripts/match.ts 6000 827431`. The first
argument counts pairs. The second seeds the deals and action sampling.
The fixed evaluation seed was separate from development games. Each pair
plays the same deal twice with the two strategies swapping seats.
Each seat has its own repeatable stream of action samples. Both strategies
receive only their own cards and public state.

The match calls the practice decision function and the earlier policy
(`classic`) directly. It counts 12,893 decisions before the flop, 11,061
on the flop, 6,260 on the turn and 3,332 on the river. No decision depends
on a native solver finishing before a deadline.

An optional third argument skips that many pairs. The recorded run used
six batches of 1,000 pairs with offsets 0 through 5,000 in steps of 1,000.
Take the final line of each batch. For each pair, x is the mean net gain
across its two hands. Add the batches’ `sum` and `squares` (sum of x²) and
divide `sum` by the total number of pairs n to get the mean. The standard
error is `sqrt((squares / n - mean²) / (n - 1))`.

## How it plays

- **Preflop** uses GTOpen mixes for all 169 starting classes. Nearby raises
  map to the closest chart sizing. The opponent sometimes sizes up strong
  hands and reduces light re-raises. It uses price and hand strength on
  unusual lines, including deep re-raises and nonstandard lesson stacks.
- **Flop through river** compares checking or calling, folding when facing
  a bet, and up to five legal bet or raise sizes. It weights every possible
  opposing holding by public actions, samples 56 flop runouts, and considers
  every remaining river on the turn. It splits ties and discounts large
  bets for uncertainty in the calling model. It limits marginal bluffs.
  This one-bet estimate omits future raises and later betting rounds.

To regenerate `src/heads.json`, set `GTOPEN` to an absolute checkout of
[mixedbits/GTOpen at cce62338](https://github.com/mixedbits/GTOpen/tree/cce623385cd9bf05868a8c05e0715b678b62ad06).
From `plugins/poker`, run

```sh
cp scripts/heads.rs "$GTOPEN/crates/solver/src/bin/heads.rs"
(cd "$GTOPEN" && cargo run --locked --release -p solver --bin heads) > src/heads.json
```

The generator uses 6,000 iterations per stack depth and rejects a missing
leaf model or a combined solver gap of 0.01 BB or more. Frequencies are
rounded to thousandths. The gap describes the precomputed game only.

## Earlier native solver experiment

At revision b1216cdc, seed 2026, the challenger lost 130 chips across 1,000
paired deals (2,000 hands). Mean gain was −0.065 chips per hand, with a paired
standard error of 0.613. The approximate 95% interval spans −1.27 to +1.14.
This run provides insufficient evidence to replace the practice opponent.

| Street | Decisions | Solver moves |
| --- | ---: | ---: |
| Preflop | 2,146 | 2,135 |
| Turn | 1,373 | 859 |
| River | 850 | 478 |

The comparison used the original quick native solver, before the separate
opt-in extended analysis build. The slower streets frequently fell back to
the existing policy. The new policy removes that timeout from the practice path.


## Adaptive play

Run `node scripts/levels.ts 200 24806 8` from `plugins/poker` (the defaults, also available as `pnpm --filter @openmente/plugin-poker bench:adaptive`): 200 hands per block, eight blocks per pattern, 1,600 hands per scripted player (6,400 across the four patterns). The recorded run used seed 24806; its block seeds were 24806, 25815, 26824, 27833, 28842, 29851, 30860 and 31869 (`seed + 1009 × block`). Each block is a fresh session with its own seeded deals; within a block each deal is played by Standard and Adaptive with the same cards, button position and action seeds. Adaptive learns only from earlier hands against that player and starts fresh in each block. The scripted Standard row uses the same postflop value model as Standard without Adaptive's reads. Results are net chips per hand at 100 BB. The recorded run took about 4.6 minutes.

| Scripted player | Standard | Adaptive | Difference | 95% CI | Paired SE | Run SE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Always checks or calls | 39.313 | 40.879 | +1.566 | -2.528 to +5.660 | 1.513 | 1.731 |
| Folds to any voluntary bet or raise | 1.476 | 1.886 | +0.410 | +0.333 to +0.487 | 0.030 | 0.032 |
| Opens for about the pot whenever possible, calls raises | 19.249 | 27.670 | +8.421 | +2.344 to +14.499 | 2.516 | 2.570 |
| Standard-style value player | 0.170 | 0.769 | +0.599 | -0.355 to +1.554 | 0.512 | 0.404 |

The paired standard error treats each hand difference as independent; learning links hands, so the
run standard error (spread of the eight block gains) is the one used in the 95% intervals, with the
two-sided Student t multiplier for seven degrees of freedom (2.365 rather than 1.96). With eight
blocks that interval is still approximate. Using a positive lower confidence bound as the criterion,
the fold-heavy and always-betting opponents are conclusive; the calling and Standard-style results
are inconclusive at this sample size. These are diagnostics against scripted strategies, not a
ranking against people or a measure of exploitability.

The learning curve averages the cumulative gain over the eight blocks at three points in each
session (chips per hand, 95% interval in brackets). The checkpoints are descriptive and not adjusted
for looking at three points.

| Scripted player | 50 hands | 100 hands | 200 hands |
| --- | ---: | ---: | ---: |
| Always checks or calls | -1.985 [-9.341, +5.371] | -0.260 [-6.410, +5.890] | +1.566 [-2.528, +5.660] |
| Folds to any voluntary bet or raise | +0.273 [+0.156, +0.389] | +0.349 [+0.280, +0.418] | +0.410 [+0.333, +0.487] |
| Opens for about the pot whenever possible, calls raises | +0.658 [-6.494, +7.809] | +5.450 [-1.226, +12.126] | +8.421 [+2.344, +14.499] |
| Standard-style value player | +1.107 [+0.258, +1.957] | +1.206 [+0.125, +2.288] | +0.599 [-0.355, +1.554] |

Adaptive uses a prior of 40% folds and 45% leads, each with the weight of 12 observations.
It adjusts the likelihood of bluffs in the learner’s range and the chance of being called.
For a bet of B into a pot of P with no call outstanding, its modeled return is
`Pr(fold) × P + Pr(call) × (equity when called × (P + 2B) − B)` before a discount on
overbets. It compares this with checking. Facing a bet, it includes the cost of calling
and the option of folding. Only bets favored by this comparison enter its postflop bluff mix.

GTO study samples chart frequencies directly for matching preflop lines. Otherwise it gives
the solver a shared budget of 4.4 seconds per response (`src/solver-limits.ts`), inside the host's
six-second ask timeout. It solves from the blinds on the flop and from public ranges on the turn
and river. Both ranges are formed before any action on that street. The solver sees the actor’s
cards and applies the current street’s actions once. Moves must be legal, have frequencies summing
to one within 0.001, match the street and pot, and pass the solver's quality checks including a gap
at most 5% of the pot and a minimum line frequency of 0.1. If any check fails, the table indicates
the fallback and records the reason by street in the plugin's aggregate solve history.

Run `pnpm --filter @openmente/plugin-poker check:solver` for the fixed six-spot native turn/river
fixture (`src/solver-fixtures.ts`); it fails if the engine is missing, falls back or exceeds the
host limit. The browser check (`scripts/play.mjs`) requires the native answer by default whenever
the engine binary for the computer is present.

## The other five games

In Omaha, Seven-Card Stud, Stud Hi/Lo and 2–7 Triple Draw the Standard opponent plays the hand out before each move
(`src/ahead.ts`). It was measured against the first practice opponent (`classic`), which goes by its share of the pot and
the price and counts no later bet. Each deal is played twice, with the seats swapped, at the game's usual stakes (blinds 1 and
2 in Omaha, bets of 10 and 20 in the others). Gains are in chips per hand.

| Game | Hands | Gain | 95% interval |
| --- | ---: | ---: | ---: |
| Omaha | 13,000 | +0.89 | +0.38 to +1.40 |
| Seven-Card Stud | 2,000 | +2.36 | +1.18 to +3.54 |
| Seven-Card Stud Hi/Lo | 2,000 | +1.08 | +0.04 to +2.13 |
| 2–7 Triple Draw | 5,000 | +1.57 | +0.69 to +2.44 |

Run `node scripts/match.ts 500 827431 <offset> <game>` from `plugins/poker`, with offsets 0, 500, 1,000 and so on, and add the
batches up as above. The first 3,000 Omaha hands left it open (+0.50, −0.53 to +1.54), so 10,000 more were played.

**Omaha Hi/Lo keeps the first opponent.** Looking ahead gained only 0.03 small bets a hand there (3,504 hands, −0.03 to
+0.09), and it lost to a player who always bets, whom the first opponent beats.

**Hold’em keeps its own.** Tried after the flop in two-player Hold’em, looking ahead lost to the opponent above by 1.52
chips a hand (53,458 hands, ±0.23).

Against two players who never look at their cards, in small bets per 100 hands (small samples):

| Game | Always bets | Always calls |
| --- | ---: | ---: |
| Omaha | +270 ± 99 | +552 ± 65 |
| Seven-Card Stud | +53 ± 37 | +52 ± 10 |
| Seven-Card Stud Hi/Lo | +26 ± 35 | +35 ± 10 |
| 2–7 Triple Draw | +120 ± 47 | +33 ± 16 |

For Omaha a small bet is 2 chips here, with 50 big blinds each. The first opponent wins more than this from a player who always
calls in Stud and 2–7, since it folds no starting hand. None of this measures play against people, or how far the opponent is
from the best play.
