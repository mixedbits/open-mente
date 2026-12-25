# The chess plugin

An official plugin. It isn't in the app's download. In a goal about chess:

- **Boards** in lessons and in the tutor's replies. A board plays the moves the text is about, with arrows and marks. From
  any point the learner can pick up a piece and go on with a line of their own, by hand, touch or keyboard, and then come back.
- **Games against the engine**, from any board or from the start, as either side and at a rating the learner chooses, from 1000 to
  3400. Every game is kept, in **Your games** under **Play chess** (folded away, five a page; never under a board in a lesson or a reply): play it back move by move, go on with it, or play on from anywhere in it. The tutor knows how it stands, or where in it the learner is. The scale, how it plays at a rating and its openings are the engine's own.
- **Two ratings** from the finished games: with help, and on their own, which takes off what the tutor's help and moves taken back are worth (`src/rating.ts`; measured by `scripts/help.ts`).
- **The tutor points.** With a game open, the steps of a board it writes about that position are drawn on the learner's own board.
- **Boards that ask.** With `answer "O-O-O"`, `right "why"` and `wrong "a hint"`, a board says at once whether the learner's move is right.
- **Puzzles that count** (`src/puzzles.ts`): practice, checkpoints and one question of a lesson's check, for concepts whose title names a topic it has some for. `puzzles.csv` holds 6,522, chosen by
  `scripts/puzzles.ts` from [Lichess's collection](https://database.lichess.org/#puzzles), which is in the public domain (CC0): positions from games, with one move clearly best and a rating from the people who tried it.
- **The rules check what models write.** Every board is played out, and so is a line in the text from move 1
  (`1. e4 e5 2. Nf3`), from the start of a game or a position the text shows. A move that can't be played goes back to the
  model, with what could be. Where the start is only a guess
  (a puzzle or an ending told in words, a line from later in a game) nothing is said, rather than something wrong.
  So does a board whose caption says that a piece is pinned when it isn't.
- **Facts for the models:** the position asked about (or the opening named), who is to move, the legal moves, and what is
  attacked, defended and pinned, so that no model has to work them out.

- **An engine judges.** [Arasan](engine/README.md) says how a position stands, the best line and what is threatened, in moves;
  and when a text says that a line wins something the other side takes back, the text goes back with the moves that do it.
  It runs on this computer, for about half a second a request. Where there is no build of it, the rules do the rest.

The board and the rules are [FigureFactory](https://github.com/mixedbits/figure-factory)'s chess add-on.

## Writing it

From the repository's root:

```sh
pnpm --filter @openmente/plugin-chess test
pnpm --filter @openmente/plugin-chess build    # makes plugins/chess/dist, the plugin's folder
node plugins/chess/scripts/browser.mjs         # then tries the built board in Chrome
OPENMENTE_PLUGINS="$PWD/plugins/chess/dist" pnpm dev
```

It is then in **Settings → Plugins**.

| File | |
| --- | --- |
| `plugin.json` | What the plugin is and what a model is told of it |
| `src/worker.ts`, `src/answer.ts` | The program the app asks: facts, checks, a figure's still picture |
| `src/frame.ts` | The board on the page, in the app's sealed frame |
| `src/figure.ts` | A board as it is written, read and drawn |
| `src/game.ts`, `src/played.ts` | The engine's move at a rating; a game, and when it is over |
| `src/puzzles.ts`, `puzzles.csv` | Setting puzzles about a concept's topics, and grading a move. `scripts/puzzles.ts` chooses them |
| `src/lines.ts`, `src/check.ts`, `src/facts.ts` | Finding the chess in a text, and what the rules say of it |
| `src/engine.ts`, `src/judge.ts`, `src/gains.ts` | Asking the engine; what it says in words; what a line is said to win |
| `src/sees.ts`, `src/claims.ts`, `src/openings.ts` | What attacks, defends and pins what; claims of a pin; openings by name |

A board in a text:

````
```interactive
kind: chess.board
title: The Ruy Lopez
moves "e4 e5 Nf3 Nc6"
step "The bishop attacks the knight that guards e5" moves="Bb5" arrow="b5>c6 c6>e5"
```
````
