# Go for OpenMente

Build from the workspace root with `pnpm --filter @openmente/plugin-go build`.
Run `OPENMENTE_PLUGINS="$PWD/plugins/go/dist" pnpm dev` and open a goal such as “Play Go” or “Learn the game of Go”.
Use the board or enter a coordinate. Back and Next replay the line. Play at any step to branch, then Original restores the lesson.

```interactive
kind: go.board
title: Capture two stones
size: 9
black: C4 D3 E3 F4 D5
white: D4 E4
moves: E5 PASS
```

Use A1 at bottom left and skip I. Sizes are 9, 13 and 19. Both area rule sets forbid suicide.
`rules: positional` (default) forbids returning to any earlier stone layout by placing a stone.
`rules: simple` forbids immediate ko recapture. Two passes end a line. Play out disputed groups before passing.
For handicap games supply 2–9 black stones with the matching handicap count. White starts with 0.5 komi.
Otherwise Black starts with 7.5 komi for White. Override with `turn` and `komi` as needed.

The tutor receives groups short of liberties and local candidate variations. Use **Liberties** and select a stone to inspect its group.
A tutor reply with the same setup and moves can highlight up to 16 points with `mark: C3 D4`.
The `analyse` tool accepts a complete board block. Lines are replayed against the board's own repetition history before being shown.
See [engine notes](engine/README.md) for platform availability and provenance. A missing or slow engine leaves the rules available.

## Play

Choose **Play Go** on a matching goal, then pick a color, size and search strength (8, 24 or 64 visits).
In a lesson, **Play from here** keeps the setup, turn, komi and complete history at that step.
Pass twice to count stones and surrounded empty points plus White's komi. Neutral regions count for neither side.
There is no automatic dead-stone adjudication. Capture dead stones before passing.
Take back your last decision, including the reply, or switch to **Study both sides**.
**Your games** resumes unfinished games and replays finished games. Games stay local to the learner.

On Apple silicon after building, run `node plugins/go/scripts/browser.mjs` from the workspace root with Playwright Chromium installed.
