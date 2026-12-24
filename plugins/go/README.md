# The Go plugin

An official plugin, like [chess](../chess). It isn't in the app's download. In a goal about Go:

- **Boards** in lessons and in the tutor's replies, 9×9, 13×13 and 19×19. A board plays the moves the text is about. From any point
  the learner can go on with stones of their own, by hand, touch or keyboard, and come back. A stone pressed shows its group's liberties.
- **Games against KataGo**, from any board or from the start, as either side, at the rank of a person the learner chooses, from 20 kyu to
  9 dan, and with a head start of stones. How a person of a rank plays is KataGo's own, from a network that learned it from people's games.
  When both have passed, KataGo says which stones are dead; they come off, and the learner accepts the count or plays on. Every game is kept in **Your games**: play it back, go on with it, or play on from
  anywhere in it. One that is over never changes.
- **The tutor sees the board that is open**, and points at it: what a board in its reply marks lights up on the learner's own.
- **Boards that ask**, and say at once whether the learner's move does it: `ask: capture D4`, `ask: escape D4`, `ask: best`.
- **Problems that count** (`src/problems.ts`): practice, checkpoints and one question of a lesson's check, for concepts whose title names a topic it
  has some for. `problems.txt` holds 534, made by `scripts/problems.ts` from games KataGo played as people of several ranks: one or two moves work,
  every other on the board has an answer that refutes it, and how hard it is comes from how likely a 15 kyu is to find it.
- **The rules check what models write:** a board that can't be, or a move that can't be played, goes back to the model with why.
- **Facts for the models:** the position asked about, who is to play, the groups short of liberties, and KataGo's best lines with what they come to.

The board is [FigureFactory](https://github.com/mixedbits/figure-factory)'s Go add-on; the engine is [KataGo](engine/README.md). Where there is no build of
it, boards, liberties, questions of capture and escape, and problems still work, and there is nobody to play against.

Not yet: enough problems about snapbacks and double atari to practise them, a rating for the learner, a build for anything but Macs with Apple silicon, and more than the first move of a longer problem.

## Writing it

From the repository's root:

```sh
pnpm --filter @openmente/plugin-go test
pnpm --filter @openmente/plugin-go build    # makes plugins/go/dist; the first time it gets the opponent's network, 94 MB
OPENMENTE_PLUGINS="$PWD/plugins/go/dist" pnpm dev
node plugins/go/scripts/browser.mjs         # after building: the board in a browser, by hand and by keyboard
```

It is then in **Settings → Plugins**. The games need OpenMente 0.4.0 or later, which gives a figure's question six seconds: a move takes one to two.

| File | |
| --- | --- |
| `plugin.json` | What the plugin is and what a model is told of it |
| `src/worker.ts`, `src/answer.ts` | The program the app asks: facts, checks, a move, a problem, a figure's still picture |
| `src/frame.ts`, `src/parts.ts`, `src/style.ts` | The board on the page, in the app's sealed frame |
| `src/rules.ts`, `src/board.ts` | The rules, a board as it is written, and drawing it |
| `src/match.ts`, `src/ranks.ts` | A game as it is kept, the count, head starts; the ranks |
| `src/opponent.ts`, `engine/play.cfg`, `engine/count.cfg` | KataGo's move as a person of a rank, and the dead stones |
| `src/engine.ts` | KataGo's best lines, for the tutor |
| `src/questions.ts` | Boards that ask something that counts for nothing |
| `src/problems.ts`, `src/reading.ts`, `problems.txt` | Setting problems about a concept's topics and grading a point; ladders and snapbacks. `scripts/problems.ts` makes them |

## A board in a text

````
```interactive
kind: go.board
title: Capture two stones
size: 9
black: C4 D3 E3 F4 D5
white: D4 E4
moves: E5 PASS
```
````

A1 is at the lower left, and there is no I. Scoring is by area, and suicide isn't allowed. `rules: positional` (the usual one here) forbids making any earlier position again by
placing a stone, `rules: simple` only taking a ko back at once. `komi` is 7.5, or 0.5 with a `handicap: 2` to 9, for which the black stones are given and White begins. `turn` says who
begins otherwise. `mark: C3 D4` rings up to 16 points. A line has at most 800 moves, and two passes end it.

An `ask` row asks about the last position. `escape` is met by any move that leaves the group two liberties or more, `capture` by any that takes it. For `best`, KataGo's
searched moves are compared: one within half a point of the best is right, and only when the others are two points or more behind; when that isn't clear, it says so.
