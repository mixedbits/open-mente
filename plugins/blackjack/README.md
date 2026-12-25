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
The net profit is 20 practice chips. Use **Back**, **Next** and **Replay** to walk the table through the hand.
The saved picture shows the last supplied step. Stop at the decision for a question. Do not supply unseen draws.

Use T for ten and c, d, h or s for suit. Examples of moves are `h4h` (hit), `s` (stand), `dTh` (double),
`p3sKh` (split and deal one replacement to each hand) and `r` (surrender).
After `/`, give the dealer's hole card and any additional draws. Up to 40 steps fit in a recording.

The table has the rules most casinos of the United States start from, so its strategy is the chart learners meet elsewhere. Six decks. With an ace or a ten up, the dealer looks for
blackjack before anyone plays, and with one the hand is over: write it `moves: s / Kc`. Dealer stands on all 17s. Surrender of the first two cards costs half the original bet.
A natural pays 3:2 unless both sides have blackjack. Other wins pay even money.
Double on two cards, including after a split. Split an equal-rank pair once and play the left hand first.
Split aces get one card each. A split 21 is ordinary. There is no insurance.

## Implementation plan

| Step | Deliverable | Verification |
| --- | --- | --- |
| BJ1 | Recorded tables, legality, totals, payouts and offline stills | Replay fixed hands through the SDK worker and sealed frame |
| BJ2 | Tutor facts, strategy, action checks and Hi-Lo | Vary unseen draws and compare visible output |
| BJ3a | Local practice, play from a decision, optional hints, save and resume | Reopen during splits and verify the same next draw |
| BJ3b | Practice and graded questions on totals, counts and decisions | Derive answers locally and suppress help in graded work |

## Licensing and provenance

OpenMente and the FigureFactory core and Blackjack add-on use Apache-2.0. The bundle includes LICENSE and NOTICE.
The hand evaluator adapts [blackjack-trainer at ea948aa](https://github.com/mixedbits/blackjack-trainer/blob/ea948aa2d15b8e1df717573f519f4cacf4ec3d55/src/utils/deck.js).
The [upstream MIT notice](licenses/blackjack-trainer.txt) ships unchanged with the plugin.
The trainer's web app, assets and charting dependencies are outside this build.
Run `pnpm --filter @openmente/plugin-blackjack test`. After building, run
`node plugins/blackjack/scripts/browser.mjs` with Playwright Chromium installed.

## Tutor

The `inspect` tool takes a table block and a zero-based replay step. After a replay action the tutor receives only
that step's visible cards, totals, available actions, and the Hi-Lo count starting at zero for this hand.
The basic strategy calculation compares expected chip returns using independent rank draws under these table rules.
It does not estimate shoe composition or recommend bet sizes. For one table in a reply, individual lines such as
`Player total: 11`, `Hi-Lo: +3` and `Basic strategy: double` refer to the last recorded step and are checked locally.

## Play

**Play blackjack** deals a shuffled six-deck practice shoe. Each new hand starts at 10 chips. **Play from here**
uses the visible decision and a fresh shoe without the visible cards. Future cards in the lesson do not carry over.
The dealer has a reserved hole card. The worker reveals it when all player hands finish and draws only if needed.
**Show hints** displays basic strategy and the running shoe count. The count resets on a fresh shoe, including
when fewer than 52 cards remain before a new deal. Every decision saves the shoe and hands locally.
Only visible cards, hand results and the exposed count go to the tutor. **Return to lesson** leaves the practice hand.

## Questions

Use `ask: total`, `ask: count` or `ask: action` at a single unfinished hand.
A lesson or tutor table gives immediate practice feedback. In OpenMente 0.4 or later, contract 3
also supplies exercises on blackjack totals, Hi-Lo counting and blackjack basic strategy.
The host receives a private versioned key. The table sends only the learner's response and
does not check answers during graded work. Basic strategy uses the independent-draw model above.
