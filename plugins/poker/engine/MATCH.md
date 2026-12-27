# Testing a new opponent

Run `node scripts/match.ts 1000 2026` from the plugin. Each deal is played
twice with the challenger in opposite seats, so the same two hands and board
go to both strategies. The first argument counts pairs. The second seeds the
deals and action sampling. Solver timing can vary with the machine and load.

The challenger samples the solver mix before the flop, on the turn and on the
river, using only its own cards and public actions. It keeps the practice
strategy on the flop, on rare lines and whenever the solver times out or
returns an unusable move. `tried` and `used` count decisions on each street,
starting before the flop. `chipsPerHand` is the challenger's mean net gain.
`standardError` uses the paired results, counting each pair once. Before
switching, check that the mean is positive by at least two standard errors
over the full 2,000 hands and inspect how often each street actually used
the solver. Interim results cannot establish a win.

## First comparison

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
the existing policy. Measure solver coverage and turnaround under a fixed
machine load before trying another candidate.
