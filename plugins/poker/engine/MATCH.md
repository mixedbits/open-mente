# The Hold’em practice opponent

The default opponent beat the previous practice policy by **12,018 chips in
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
