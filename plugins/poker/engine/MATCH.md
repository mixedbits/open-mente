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

Run `node scripts/levels.ts 200 24806 3` from `plugins/poker` (the defaults): 200 hands per block,
three blocks per pattern, 600 hands per scripted player. Each block is a fresh session with its
own seeded deals; within a block each deal is played by Standard and Adaptive with the same cards,
button position and action seeds. Adaptive learns only from earlier hands against that player and
starts fresh in each block. The scripted Standard row uses the same postflop value model as
Standard without Adaptive's reads. Results are net chips per hand at 100 BB.

| Scripted player | Standard | Adaptive | Difference | 95% CI | Paired SE | Run SE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Always checks or calls | 43.938 | 46.772 | +2.833 | -18.561 to +24.227 | 2.376 | 4.972 |
| Folds to any voluntary bet or raise | 1.515 | 1.915 | +0.400 | +0.350 to +0.450 | 0.049 | 0.012 |
| Opens for about the pot whenever possible, calls raises | 22.778 | 33.150 | +10.372 | -14.919 to +35.662 | 4.173 | 5.877 |
| Standard-style value player | 1.790 | 2.285 | +0.495 | -1.860 to +2.850 | 0.602 | 0.547 |

The paired standard error treats each hand difference as independent; learning links hands, so the
run standard error (spread of the three block gains) is the one used in the 95% intervals, with the
two-sided Student t multiplier for two degrees of freedom (4.303 rather than 1.96). With three blocks
that interval is still approximate. Using a positive lower confidence bound as the criterion, only
the fold-heavy opponent is conclusive; the calling, betting and Standard-style results are
inconclusive at this sample size. These are diagnostics against scripted strategies, not a ranking
against people or a measure of exploitability.

The learning curve averages the cumulative gain over the three blocks at three points in each
session (chips per hand, 95% interval in brackets):

| Scripted player | 50 hands | 100 hands | 200 hands |
| --- | ---: | ---: | ---: |
| Always checks or calls | -1.907 [-30.203, +26.389] | +1.047 [-26.345, +28.439] | +2.833 [-18.561, +24.227] |
| Folds to any voluntary bet or raise | +0.360 [+0.002, +0.718] | +0.383 [+0.158, +0.609] | +0.400 [+0.350, +0.450] |
| Opens for about the pot whenever possible, calls raises | +3.147 [-17.061, +23.355] | +4.870 [-18.277, +28.017] | +10.372 [-14.919, +35.662] |
| Standard-style value player | +0.787 [-0.331, +1.905] | +0.827 [+0.118, +1.536] | +0.495 [-1.860, +2.850] |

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
