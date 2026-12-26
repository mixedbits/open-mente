# Blackjack for OpenMente

Use the [plugin guide](../../docs/PLUGINS.md) to run this contract 3 plugin from source.
From the workspace root, run `pnpm --filter @openmente/plugin-blackjack build`, then
`OPENMENTE_PLUGINS="$PWD/plugins/blackjack/dist" pnpm dev`. Open a goal about blackjack.

## Record a hand

```interactive
kind: blackjack.table
title: Double on eleven
player: 5s6c
dealer: 6d
bet: 10
moves: dTh / Ts 9c
```

The player doubles, receives a ten and finishes on 21. The dealer reveals a ten and draws a nine to bust.
The net profit is 20 practice chips. Use the slider, **Back**, **Next** and **Play** to walk the table through the hand.
The saved picture shows the last supplied step. Stop at the decision for a question. Do not supply unseen draws.

Use T for ten and c, d, h or s for suit. Examples of moves are `h4h` (hit), `s` (stand), `dTh` (double),
`p3sKh` (split and deal one replacement to each hand) and `r` (surrender).
After `/`, give the dealer's hole card and any additional draws. Up to 40 steps fit in a recording.

The table has the rules most casinos of the United States start from, and its strategy is that of [Optimal Blackjack Strategy](https://people.tamu.edu/~phoward/m442/strategy21.pdf), a paper at Texas A&M University. Six decks. With an ace or a ten up, the dealer looks for
blackjack before anyone plays, and with one the hand is over: write it `moves: s / Kc`. Dealer stands on all 17s. Surrender of the first two cards costs half the original bet.
A natural pays 3:2 unless both sides have blackjack. Other wins pay even money.
Double on two cards, including after a split. Split an equal-rank pair once and play the left hand first.
Split aces get one card each. A split 21 is ordinary. There is no insurance.

## Licensing and provenance

OpenMente and the FigureFactory core and Blackjack add-on use Apache-2.0. The bundle includes LICENSE and NOTICE.
The hand evaluator adapts [blackjack-trainer at ea948aa](https://github.com/mixedbits/blackjack-trainer/blob/ea948aa2d15b8e1df717573f519f4cacf4ec3d55/src/utils/deck.js).
The [upstream MIT notice](licenses/blackjack-trainer.txt) ships unchanged with the plugin.
The trainer's web app, assets and charting dependencies are outside this build.
Run `pnpm --filter @openmente/plugin-blackjack test`. After building, run
`node plugins/blackjack/scripts/browser.mjs` with Playwright Chromium installed.

## Who works what out

A model is asked only for words. Which move is right, why, what another costs and which hand to practice next are worked out
by the plugin's own code, at once and for no tokens.

| File | |
| --- | --- |
| `src/rules.ts`, `src/table.ts` | What may be done at the table, a hand as it is written, and drawing it |
| `src/visuals.ts` | The chart and the bars |
| `src/strategy.ts` | What each move is worth on average, the paper's strategy, and the Hi-Lo count. `chart.test.ts` holds it to the paper's tables |
| `src/levels.ts` | The simple rules, the plays and bets by the count. `levels.test.ts` works out what the rules cost, and that each play changes where the plugin's own sums say, within one |
| `src/coach.ts` | A move judged, with the reason and its cost; what the learner misses, and the next hand to practice; how much of a result was the moves and how much luck; what the tutor is told |
| `src/practice.ts` | The shoe and the hand being played |
| `src/exercises.ts` | Questions that count |
| `src/frame.ts`, `src/style.ts` | The table on the page |

## Play

**Play blackjack** deals from a shuffled shoe, of six decks until another number is chosen. **Play from here** goes on from the decision shown, with a fresh shoe
without the cards that are out; what the lesson has later doesn't carry over. After each move the table says whether it was basic
strategy, why, and what it gave away. The dealer's hole card is set aside at the deal and shown when the hands are finished.

- **Practice misses** deals the kinds of hand the learner got wrong until each is right twice, and among them others worth practicing.
- After a move, bars show what each move that was open comes to on average, in chips.
- **Chart** opens the whole of basic strategy, the paper's tables in one, with this hand outlined and a dot on those still missed. It fills the window in an app that lets a figure be large (after 0.6.0), and the figure before that. Opened before a move it is help, like a hint.
- **Strategy** sets what moves are judged by:
  - **Simple**: five rules to begin with, which give away about half a bet in a hundred. A verdict names the rule, and what basic strategy will say later where it differs.
  - **Basic**: the chart.
  - **Count**: the chart, changed at 16 kinds of hand by the true count (the Illustrious 18, without insurance and without 9 against a 2, which the paper always doubles), and a bet that goes up with it. The table shows how many decks are left; the learner keeps the count. A verdict tells the count, and practice deals those hands with a count near where the move changes.
- **Hints** says the best move first. A move made with a hint, or after asking the tutor, isn't counted in the learner's share.
- **Ask me the count** asks for the shoe's running count after each hand. A shoe is changed when fewer than 52 cards are left, or 26 of a single deck.
- **Reset**, pressed twice, begins anew: no chips won or lost, no share, no misses, no hands before for the tutor, and a new shoe. The strategy, the bet and the number of decks stay. In a lesson, **Hints** and practice are off again, as they are whenever **Play from here** starts a table. In a lesson it goes back to the lesson's hand, too: there is no other way back from a table played on. An older table opened later takes up the new start.
- **Decks** sets how many the shoe has: 1, 2, 4, 6 or 8. The next hand begins the new shoe. The averages, the count and the tutor go by it. The chart is the same for all, and so are the numbers from which the count changes a move, which are meant for several decks. A lesson's own walk through a hand, questions, and the tutor's look at a written hand go by six; **Play from here** goes by the learner's.
- The bet is for the next hand. Chips won and lost, the share and the misses go on from table to table.

## Tutor

With a table open the tutor is told its visible cards, the best move and why, what each move is worth in parts of the bet, the
learner's share and last misses. It is told to go by those and to answer in words, since the learner has the cards in front of them.
A learner who plays by the simple rules or the count has that move told too; the `strategies` tool gives the rules and plays in full when a model asks for them.
The `inspect` tool takes a table and a step of its replay, and tells the same of that step only. For one table in a reply, lines of
their own such as `Player total: 11`, `Hi-Lo: +3` and `Basic strategy: double` are checked against its last step.

## Questions

`ask: total`, `ask: count` or `ask: action` at a single unfinished hand. In a lesson or a reply the table answers at once. Those that
count are made for concepts about totals, Hi-Lo counting and basic strategy: decisions over the whole chart, hardest where the two
best moves are closest, and totals and counts of up to six of the player's cards. The key is private, and the table says nothing of the answer.

Not yet: a dealer who hits soft 17, and keeping whole hands to look back at.
