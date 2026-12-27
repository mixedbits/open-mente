# Algorithms and data structures for OpenMente

Runs an algorithm a step at a time: the state it is in, the Python beside it with the line lit, what the step does and why, and
the operations counted. The plugin's code works out every step; a model only names the algorithm and its input.

Use the [plugin guide](../../docs/PLUGINS.md) to run it from source. From the workspace root, run
`pnpm --filter @openmente/plugin-algorithms build`, then `OPENMENTE_PLUGINS="$PWD/plugins/algorithms/dist" pnpm dev`, and open a goal about algorithms.

```interactive
kind: algorithms.run
title: Quicksort
run: quick
input: 5 2 9 1 7
```

| `run` | Other rows |
| --- | --- |
| `insertion`, `selection`, `bubble`, `merge`, `quick` | `input`: up to 12 whole numbers |
| `counting`, `radix` | the same, from 0 to 9 and from 0 to 999 |
| `binary-search`, `pair-sum` | `input`: up to 16 numbers, sorted; `target` |
| `window-sum` | `input`: up to 16 numbers; `size` of the window |
| `longest-unique` | `input`: up to 16 letters or digits |
| `hash-chaining`, `hash-probing` | `size`: 2 to 11 slots; `input`: up to 12 of `24`, `get 24`, `delete 24` |
| `bst`, `linked-list` | `input`: the same; a list has 6 nodes at most, its keys from 0 to 99 |
| `avl` | `input`: up to 12 keys to put in |
| `heap` | `input`: up to 12 of `24`, `pop`; the least comes out first |
| `queue` | the same, and `size`: 2 to 11 slots |
| `reverse-list` | `input`: up to 6 numbers from 0 to 99 |
| `brackets` | `input`: up to 14 of `()[]{}` |
| `coins` | `input`: up to 5 coins from 1 to 99, each once; `target`: the amount, 1 to 15 |
| `subset-sum` | `input`: up to 6 numbers from 1 to 99; `target`: 1 to 12 |
| `rods` | `input`: up to 8 prices from 0 to 99, for length 1, 2 and so on |
| `lis` | `input`: up to 10 whole numbers |
| `lcs` | `input`: two words of up to 7 letters or digits, `ABCB BDCA` |
| `fib`, `fib-memo` | `input`: n, from 2 to 5, or to 6 with the memo |
| `subsets`, `permutations` | `input`: up to 3 letters or digits, each once, `abc` |
| `queens` | `input`: 2 to 5 queens, on a board of as many rows |
| `bfs`, `dfs` | `input`: up to 14 edges between up to 8 nodes, `A-B`, or `A>B` for one way; `start`: a node, or else the first |
| `dijkstra`, `bellman-ford` | the same, with weights, `A-B:4`, or else 1. Only `bellman-ford` takes weights below 0, and 12 edges at most, `A-B` counting as two |

[`scripts/figures.txt`](scripts/figures.txt) has one of each. `mode: play` opens a figure with the learner making the moves.

## Your move

Under **Your move** the run stops wherever something is decided: the learner taps the place a value goes, the pair that swaps next, the
bucket, the place a search looks at next, or the node it ends at. A wrong move is answered with what decides it, not with the answer, and can be tried again.
**Show me** gives the answer, and isn't counted as theirs. A move that is as good as the code's is taken, with why the code makes another (equal values, two middles).
Then the run goes on by itself to the next decision. **New numbers** makes another input.

**Practice algorithms** on a goal's page opens it with every algorithm to choose from.

## Questions that count

For a concept whose title names one of its topics, the plugin sets practice, checkpoint questions and one question of the lesson's check, and grades them: a list after two passes of a sort, a heap after a pop, the order nodes are visited in, how many calls are made. There is
one kind of question for each algorithm, on a new input each time, and no model is asked. The figure stands at its start with the code; the learner puts the answer together from the values, or types a number. Afterwards the same input can be watched step by step.
Among the coding problems of a programming concept they come with an app after 0.8.1; an app before that asks for them only where a concept has no practice of its own.

A question is a figure with a row `ask`, which only the plugin writes. It is kept for years: `src/questions.ts` must go on reading each one.

## What is given away

- **Where it starts is all that is given away.** The picture that is kept, and a figure in a question that counts, stay at the first step.
- **The tutor** is told the step the learner is at, and that they haven't seen the ones after it. While they make the moves it is told what they are asked and what they tried, and not the answer. The `trace` tool gives a model the whole run when it needs it; the app holds it back while a graded question is open.
- **A block that can't be run** (binary search on numbers out of order) is sent back to the model with the reason.

| File | |
| --- | --- |
| `src/block.ts` | A figure's rows |
| `src/code.ts` | The Python that is shown, its lines named |
| `src/record.ts` | What a run is: steps, their pictures, decisions |
| `src/runs.ts`, `src/structures.ts`, `src/trees.ts`, `src/graphs.ts`, `src/tables.ts`, `src/calls.ts` | Each algorithm, recorded a step at a time |
| `src/turn.ts`, `src/fresh.ts` | The learner's moves judged; new inputs |
| `src/questions.ts` | Questions that count: their topics, how each is read off its run, and graded |
| `src/picture.ts`, `src/net.ts`, `src/tiles.ts`, `src/theme.ts` | A step drawn, in the app's own colors, and in words |
| `src/motion.ts` | One step to the next: a value goes from where it was to where it is |
| `src/highlight.ts` | The Python's colors |
| `src/frame.ts`, `src/answer.ts` | The figure on the page; what the app asks |

`turn.test.ts` holds each right move, worked out before the run makes it, to what the run then does. `questions.test.ts` works out every answer a second time, with plain code of its own. `code.test.ts` needs `python3`: it runs the code that is shown on random inputs, and holds each run to its result, its lines, its counts and its states.
To check the built plugin: `node packages/gateway/scripts/conform.ts plugins/algorithms/dist plugins/algorithms/scripts/figures.txt`.
