# Shared simulations in OpenMente

## SIM0 audit

The [Plugin SDK](PLUGINS.md) already handles the sealed frame, worker requests, saved state, records and tutor context. The proposed Simulation SDK can manage the progression of a public experiment inside either environment. Each plugin still decides what a step means and what a learner may see.

| Plugin | Replay and controls | Randomness | Grading and tutor view |
| --- | --- | --- | --- |
| [Chess](../plugins/chess/src) | `played.ts` rebuilds legal moves. The frame seeks through positions, schedules playback and tracks variations. | `puzzles.ts` accepts a chance function for puzzle ordering. | `gradeMove` checks the private key. The frame describes the reviewed position and preserves the game separately. |
| [Go](../plugins/go/src) | `rules.ts` reconstructs a position at a move. The frame handles playback, passes and counting. | `problems.ts` accepts a chance function for selection. | `gradePoint` checks a board point. Review reports the selected move, side and match context. |
| [Blackjack](../plugins/blackjack/src) | `frame.ts` walks recorded steps and can start practice at a decision. | `practice.ts` uses worker randomness for the shoe. | `answer.ts` routes decision grading. The tutor gets a visible hand description from the selected frame. |
| [Poker](../plugins/poker/src) | `lesson-table.ts` restores a step, steps back and forward and restarts. Graded questions show the last supplied position. | `equity.ts` enumerates small spaces and samples larger ones with a fixed seed. | `answer.ts` grades the river drill. The replay saves only the step and describes visible cards and chips. |

## First shared functions

1. A bounded replay cursor for recorded frames. Keep the existing Poker `{ step }` format, ignore invalid saved positions and preserve the graded view. Leave rendering, playback timing and tutor wording with the plugin.
2. A repeatable number stream for experiments. Preserve Poker's 3,000-trial results and exact enumeration. Never use a predictable stream for hidden deals, identifiers or private grading keys.
3. An action history for new experiments. Record validated public actions, seed, simulation version and cursor. Recompute state on restore, reject incompatible saves, and discard redo after a new action. Test resuming against uninterrupted play.

Keep the first implementation free of UI and engine dependencies. Exercise it with Poker and a small sampling experiment before extracting controls. Check each migration against its old saves and worker replies. Chess and Go keep their rule engines, and Blackjack keeps its own practice and shoe handling. No host contract change is needed.

## Migrations

**Blackjack (SIM9).** The walk through a recorded hand uses `replay` and `timeline`. What stays its own, and why:

- The shoe: it must not be predictable, and `randomStream` is.
- Grading: one listed answer or another is a single line already.
- The worth bars: they go below zero, which `dataTable` refuses.
- The save `{ index }`: it is read into the cursor, so older saves open at their step.

**Chess and Go: not migrated.** Their row has a button to the end of a game, where `timeline` has only its slider for
that. They also draw everything under the board anew at each step, while `timeline` has to stay in place to go on playing and to
keep the keyboard. Little of their own code would go. Go has a plain slider of its own above that row.

## Removed

What no plugin used was removed on 2026-12-25: `simulation` (the action history of point 3 above), `uniform`, `bernoulli`,
`normal`, `summarize`, `monteCarlo`, `integrate`, `sequence` and `weighted`. A statistics or physics plugin that needs them can
take them from commit `fae33b4d`, with their tests.
