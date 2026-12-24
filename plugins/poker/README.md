# Poker for OpenMente

The first lesson teaches a heads-up Texas Hold’em river call. In a poker goal, open
a lesson about river pot odds. The lesson writer can embed the table, and the host can supply it as a graded exercise.

```interactive
kind: poker.table
spot: river-call-v1
```

The learner chooses Call or Fold and enters the break-even equity. Under the lesson's equilibrium
assumption, both actions have effectively the same EV. The equity answer must be within 0.1 percentage
point of the exact threshold. In ungraded practice, checking the answer reveals the opponent's modeled
range and a slider for changing bluff frequency. In a graded exercise the frame sends the response to
OpenMente. The host grades it using the worker and reveals the solution after submission.

## Build and try

```sh
pnpm --filter @openmente/plugin-poker build
OPENMENTE_PLUGINS="$PWD/plugins/poker/dist" pnpm dev
```

`pnpm --filter @openmente/plugin-poker test` checks the worker and lesson grammar.
With Chromium installed for Playwright, run `node plugins/poker/scripts/browser.mjs` from the root.

## Reproduce the data

The worker and frame need only the generated TypeScript data and FigureFactory. PokerKit and
MixedBits Poker Solver are authoring tools for this first curated lesson. The PokerKit adapter replays
every compatible opponent combo, confirms both legal decisions and checks the settlement of each.
The solver generates the ranges and reveals them only after submitting the ungraded attempt.

The source revisions are PokerKit `e1243724d05c2ac9c8f907abc478c6593fc87176` (MIT) and
Poker Solver `41c81d89124e6520b57cf9ca36b87d91c63f7e4d` (Apache-2.0).
From `plugins/poker`, regenerate with a checkout of each repository:

```sh
PYTHONPATH=/path/to/pokerkit node scripts/generate.mjs /path/to/poker-solver
```

The standalone release includes the original lesson data, FigureFactory's license notices, and the
bundled worker and frame. The full multi-variant rules engine is a later roadmap step.
