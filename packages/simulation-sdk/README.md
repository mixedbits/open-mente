# Simulation SDK

Import the functions you need from `@openmente/simulation-sdk` in a plugin worker or frame.
The SDK has no runtime dependencies. It uses the [existing plugin contract](../../docs/PLUGINS.md) for persistence through the calling plugin.

## Recorded frames

Use `replay(frames.length, kept)` for a nonempty recording. Read `index`, `canUndo` and `canRedo` to draw the selected frame and enable controls. Call `undo()`, `redo()` or `reset()` to navigate. The saved shape is `{ step: number }`. Invalid positions start at zero. See [Poker](../../plugins/poker/src/lesson-table.ts) for a graded view and public tutor description.

## Repeatable experiments

```ts
import { simulation } from "@openmente/simulation-sdk";

const dice = simulation({
  key: "statistics/d6/v1",
  initial: { rolls: 0, total: 0 },
  advance(state, action, random) {
    if (action !== "roll") return undefined;
    return { rolls: state.rolls + 1, total: state.total + 1 + Math.floor(random() * 6) };
  },
}, 42);

dice.step("roll");
const saved = dice.snapshot();
dice.step("roll");
dice.restore(saved);
dice.step("roll"); // Same second roll.
```

Use small, structured-cloneable states. Keep transitions synchronous, deterministic and free of side effects. Validate each action and return `undefined` to reject it. Use only the supplied random function during a transition. For sampling without history, `randomStream(seed).next()` draws a fraction in [0, 1). Pass the stream's numeric snapshot back to `randomStream` to resume.

Save the simulation snapshot with `openmente.keep` and describe only what the learner sees. Restore with the same key and unsigned 32-bit seed. Change the key when configuration or rules change. Restore replays all actions including redo history, returning false on an incompatible snapshot or rejected action. Undo followed by an accepted step replaces the redo branch. Reset clears the experiment.

A run holds up to 256 actions. Keys and actions each allow 1–128 JSON-encoded characters excluding the surrounding quotes. The snapshot contains the seed and all actions. **Use public data only.** Keep hidden hands, future answers and grading keys in the worker.

## Controls in a plugin frame

Import `controlStyles`, `quantity`, `toggle` and `timeline` from `@openmente/simulation-sdk/controls`.
Include `controlStyles` once in the frame stylesheet. Controls inherit the frame’s text color
and color scheme. Set `--sim-accent` to customize native range and checkbox colors.

```ts
const speed = quantity("Speed (m/s)", 0, 20, 5, updateSpeed);
const trail = toggle("Show path", false, showPath);
const cursor = replay(frames.length, kept);
const playback = timeline("Experiment step", cursor, () => draw(cursor.index));
root.append(speed.element, trail, playback.element);
draw(cursor.index);
```

The slider and number field share one value. Only valid edits call the callback. An unfinished
or out-of-bounds edit reverts on blur. Use `speed.set(5)` to reset both fields without firing
the callback. The checkbox calls its handler with the new boolean value.

The timeline displays steps starting at one and stores zero-based positions. Arrow keys, Home
and End seek on the range input. Manual navigation pauses playback. Playback requires an explicit
Play action and advances through still frames without transitions. Call `playback.pause()` to stop
it when hiding a panel. A removed timeline stops on its next tick. Keep graded views separate
from any controls that could reveal an answer.

Run `node plugins/poker/scripts/browser.mjs` from the repository root after building Poker
to exercise the controls in a sealed frame with Playwright Chromium.
