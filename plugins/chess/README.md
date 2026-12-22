# The chess plugin

An official plugin. It isn't in the app's download. In a goal about chess:

- **Boards** in lessons and in the tutor's replies. A board plays the moves the text is about, with arrows and marks. From
  any point the learner can pick up a piece and go on with a line of their own, by hand, touch or keyboard, and then come back.
- **The rules check what models write.** Every board is played out, and so is a line in the text from move 1
  (`1. e4 e5 2. Nf3`), from the start of a game or a position the text shows. A move that can't be played goes back to the
  model, with what could be. Where the start is only a guess
  (a puzzle or an ending told in words, a line from later in a game) nothing is said, rather than something wrong.
  So does a piece said outright to be pinned, when it is in no position shown.
- **Facts for the models:** the position asked about (or the opening named), who is to move, the legal moves, and what is
  attacked, defended and pinned, so that no model has to work them out.

It is not a chess engine: it knows what may be played, not what is good. The board and the rules are
[FigureFactory](https://github.com/mixedbits/figure-factory)'s chess add-on.

## Writing it

From the repository's root:

```sh
pnpm --filter @openmente/plugin-chess test
pnpm --filter @openmente/plugin-chess build    # makes plugins/chess/dist, the plugin's folder
OPENMENTE_PLUGINS="$PWD/plugins/chess/dist" pnpm dev
```

It is then in **Settings → Plugins**.

| File | |
| --- | --- |
| `plugin.json` | What the plugin is and what a model is told of it |
| `src/worker.ts`, `src/answer.ts` | The program the app asks: facts, checks, a figure's still picture |
| `src/frame.ts` | The board on the page, in the app's sealed frame |
| `src/figure.ts` | A board as it is written, read and drawn |
| `src/lines.ts`, `src/check.ts`, `src/facts.ts` | Finding the chess in a text, and what the rules say of it |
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
