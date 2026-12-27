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

## Your code

Under **Your code** the learner writes the function in Python, and the figure plays what it does: the line that runs, the lists as they change, the names under the places they stand for, each call and what it gives back.
It is held to the right answer on the input shown and on up to 11 others, chosen for where such code goes wrong (one number, equal ones, a target that isn't there) or new each time. The first it fails can be watched. Any right answer is taken: another pair with the sum, subsets in another order.
An error is shown at its line, and code that goes on for more than 100,000 lines is stopped, with how it began. What it prints is shown too. It is there for every run.

For a structure the learner writes each of its functions (`put`, `get`, `delete`, `pop`), and the figure does the operations of its input with them, one after another, and tells at which one something goes wrong. After the last it takes everything out, or looks for every key, to see what no operation showed.
Linked lists and trees are drawn as their nodes and links stand at each line, also when they are in pieces or go round in a circle; a heap as its list and its tree; a graph with the nodes the code's names stand for, those it has seen, and its distances. `Node` and the queue are given.

The code runs in the app's sandbox (`openmente.python`), never in the plugin's process, and needs an app after 0.8.1; without it the mode isn't offered. It isn't graded. The tutor is told the code and what came of it, and to help find what is wrong instead of writing it.

## How the work grows

A second figure, `algorithms.growth`, charts what an algorithm counts against n, beside the curves it is held to:

```interactive
kind: algorithms.growth
title: Two sorts
runs: insertion merge
order: sorted
```

`runs` is 1 to 4 that count the same: `insertion`, `selection`, `bubble`, `merge`, `quick`, `heap` (all in, then all out); or `bst`, `avl`; or `fib`, `fib-memo`; or `subsets`,
`permutations`; or one of `binary-search`, `pair-sum`, `lis`, `rods`, `lcs`. `order`, for the sorts and trees, is `random`, `sorted` or `reversed`, and the learner can switch it.
Every point is counted by running the algorithm at that size, with the counters its steps show; nothing is estimated. Random numbers come in one order, always the same. The curves are drawn as they are, not fitted: selection sort makes about half of n² comparisons, and is seen to.
The learner moves n with the slider or on the chart, and reads each count, the count at half that n (at n − 1 where one more multiplies the work), and how many times as much it is.

**Growth** on a run opens its chart, set beside another algorithm where one counts the same, and leads back to the step it was opened from.

## Interview practice

`kind: algorithms.interview`, with no rows, or **Interview** beside the algorithms under **Practice algorithms**. Rounds of six cards, of two kinds, mixed so that what comes next gives nothing away:

- **Name it.** A problem in a few sentences: which pattern fits, and then what it costs. A wrong one is answered with what in the problem points to the right one. 25 problems, written for this plugin.
- **Break it.** Python that is wrong for some inputs, or slow: type an input that shows it. The plugin works out what the code gives and what it should give, so any input that breaks it counts, not only the one we know of. 16 pieces of code.

Cards not met yet come first, then those that took help. It is for practice: it isn't graded, and says nothing in a question that is.

## Questions that count

For a concept whose title names one of its topics, the plugin sets practice, checkpoint questions and one question of the lesson's check, and grades them: a list after two passes of a sort, a heap after a pop, the order nodes are visited in, how many calls are made. There is
one kind of question for each algorithm, on a new input each time, and no model is asked. The figure stands at its start with the code; the learner puts the answer together from the values, or types a number. Afterwards the same input can be watched step by step.
Among the coding problems of a programming concept they come with an app after 0.8.1; an app before that asks for them only where a concept has no practice of its own.

A question is a figure with a row `ask`, which only the plugin writes. It is kept for years: `src/questions.ts` must go on reading each one.

## What is given away

- **Where it starts is all that is given away.** The picture that is kept, and a figure in a question that counts, stay at the first step; a chart has only its axes and names there.
- **The tutor** is told the step the learner is at, and that they haven't seen the ones after it. While they make the moves it is told what they are asked and what they tried, and not the answer. The `trace` tool gives a model the whole run when it needs it; the app holds it back while a graded question is open.
- **A block that can't be run** (binary search on numbers out of order) is sent back to the model with the reason.

| File | |
| --- | --- |
| `src/block.ts` | A figure's rows |
| `src/code.ts` | The Python that is shown, its lines named |
| `src/record.ts` | What a run is: steps, their pictures, decisions |
| `src/runs.ts`, `src/structures.ts`, `src/trees.ts`, `src/graphs.ts`, `src/tables.ts`, `src/calls.ts` | Each algorithm, recorded a step at a time |
| `src/turn.ts`, `src/fresh.ts` | The learner's moves judged; new inputs |
| `src/growth.ts`, `src/growthFrame.ts` | How the work grows: its rows, its counts, the chart; and that figure on the page |
| `src/problems.ts`, `src/flaws.ts` | Interview practice: the problems; the code to break, with what it does |
| `src/interview.ts`, `src/interviewFrame.ts` | A round of cards, and how it is shown |
| `src/ownPython.ts`, `src/own.ts` | The learner's own code: the Python that follows it line by line, and the steps read from what it wrote down |
| `src/ownFrame.ts`, `src/editor.ts` | How that is shown, and the editor |
| `src/questions.ts` | Questions that count: their topics, how each is read off its run, and graded |
| `src/picture.ts`, `src/net.ts`, `src/tiles.ts`, `src/theme.ts` | A step drawn, in the app's own colors, and in words |
| `src/motion.ts` | One step to the next: a value goes from where it was to where it is |
| `src/highlight.ts` | The Python's colors |
| `src/frame.ts`, `src/answer.ts` | The figure on the page; what the app asks |

`turn.test.ts` holds each right move, worked out before the run makes it, to what the run then does. `questions.test.ts` works out every answer a second time, with plain code of its own, and `growth.test.ts` most counts of the charts. `interview.test.ts` needs `python3` too: it holds what is said of each piece of code that gives wrong answers to what the Python does. `own.test.ts` needs it as well: it runs the shown code as if the learner had written it, and code with faults. `code.test.ts` needs `python3`: it runs the code that is shown on random inputs, and holds each run to its result, its lines, its counts and its states.
To check the built plugin: `node packages/gateway/scripts/conform.ts plugins/algorithms/dist plugins/algorithms/scripts/figures.txt`.
