# The solver

Works out good play in a Hold’em hand between two players: how often each move is made, and what it is worth. `src/solver.ts` asks it.

The solving is [GTOpen](https://github.com/MatthewPDingle/GTOpen)’s, under the Apache license in `LICENSE`. Built from our fork, `mixedbits/GTOpen`, at
commit `cce62338`, with one program of ours added, `holdem.rs`: it reads a question, solves street by street from the deal on, and
narrows the hands each player may hold by the moves they made. Its first lines say what a question looks like.

| File | |
| --- | --- |
| `cache/leaf_net_v4.bin` | GTOpen’s network for what a hand is worth on the flop, made smaller by `trim.mjs`: 4 MB of its 38, with the same answers to the bit |
| `cache/preflop_eq169_exact.bin`, `cache/realization_fit.json` | GTOpen’s tables, as they are there |
| `darwin-arm64/holdem` | The program for a Mac with Apple silicon, macOS 11 or later |
| `linux-x64/holdem`, `linux-arm64/holdem` | For Linux, with nothing to install beside it |
| `win32-x64/holdem.exe` | For Windows 10 or later |

`NOTICE` has the licenses of what else is in the programs. Those for Intel and AMD need a processor with AVX2, as most since 2015 have. Where there is no program, or it doesn’t
run, the plugin goes on without a solver. `./build.sh /path/to/GTOpen` builds all four from a Mac.

**Release status.** The Mac executable rebuilt for river betting has an ad hoc
signature for local testing. Sign and notarize it through the release process
before publishing the plugin. Windows remains unsigned.

**Platform checks.** This revision was exercised on Apple silicon. CI runs the
native solver check and the poker plugin's tests on Windows with `win32-x64/holdem.exe`.
The previous revision was also tested on ARM Linux, translated Intel Linux and under Wine.
Check the rebuilt binaries on those platforms before release.

## How good it is

It has bet sizes to choose from, not every amount: those played and a few usual ones. A flop is solved with bets on the flop and the turn, and checked down after that.
`off` in an answer is what both players could still gain by playing perfectly against it, in percent of the pot, on the street of the hand where that is most.

| Asked about, on an M2 Max | Time |
| --- | --- |
| Before the flop | 0.3 seconds, up to 3 after many raises |
| A turn or river with both players’ hands given | under half a second |
| Anything from the flop on, solved from the deal | 5 seconds or more |

`src/solver.ts` gives no answer rather than a poor one: when `off` is over 10, the hand’s own mix is worth much less than its best move, or the time was too short to settle the hands held before the flop. With 1.3 seconds that is every hand that went through
a flop and many with four raises or more, and with 5 still some. So what is asked while someone waits is before the flop, and the rest is worked out in the background. A slower computer needs longer.

A move that was made counts as made at least one time in ten, by the hands that lose the least by it, since people do bet where the solver never
would. `rare` says roughly how often the solver makes it: below 0.1, the hands assumed are a guess. What a hand is worth is then rough as well: a stack a
hundredth of a chip bigger, or another system's program, can change it by a chip or two, and by five for a move that is clearly worse.

[postflop](https://github.com/ucsandman/postflop) (MIT, our fork’s commit `5fc7ee3d`), a solver by other people, checks it. On 114 hands of two rivers and a turn, with the same hands and bet sizes,
postflop’s mix is worth at most 0.06 chips less than the best move here, in pots of 20 and 30, and 0.01 on average. Some are in `src/solver.test.ts`. That checks the solving, not the hands assumed.

### Prepared flop results

Run `python3 scripts/deep.py /path/to/GTOpen` from the plugin with a disposable
checkout at the revision above. It builds an offline copy of the bridge that
includes river bets and collects every available hand at the decision. The
shipped executable stays on its interactive time budget. The deeper model uses
a 75% pot river bet, with no raises on later streets. Its estimated gap must be
under 2% of the pot. Timed runs can differ slightly.

The examples cover the guide's pot-sized flop bet after a limp and two
single-raised pots checked to the button on dry and two-tone boards. The lookup
requires the same board ranks, suit relationships, action sequence and stack
depth. It scales chip EV with the blinds. A different spot, an absent hand or
an unreliable mix goes through the ordinary solver. The tutor distinguishes a
prepared answer from a flop that checks down the river.

The native bridge also accepts `river_bets: true` for an explicit extended flop
solve. It keeps the 75% pot river bet and omits raises on later streets. The
plugin limits this to four solver threads and 110 seconds, leaving ten seconds
for startup and transport. Reproduce the browser check from the project root
with `CHECK_DEEP=1 node plugins/poker/scripts/builder.mjs`.

### Preflop charts for built hands

Use `python3 scripts/charts.py /path/to/GTOpen` from the plugin in a
disposable checkout at the revision above. Generation runs offline and can
take hours. Each chart uses 200 iterations, 100 BB stacks, 0.5/1 blinds, no
ante and no limping. The model allows opening to 2.5 BB and one re-raise to
7.5 BB. It uses card removal and GTOpen's calibrated estimates of postflop
value, which retain the rake in their training data. These are estimates for
this restricted tree. They cannot grade an unconstrained strategy decision.

The chart includes 169 starting hand classes per decision. The row alternates
frequency in thousandths and EV in thousandths of a big blind for each action.
The tutor gets only the acting player's row, with EV measured from folding.
The hand builder uses the full seat list even if the picture omits a player.
Nine people can play a hand even though only eight fit in a picture.
