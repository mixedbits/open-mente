# Simulation SDK

Import the functions you need from `@openmente/simulation-sdk` in a plugin worker or frame.
The SDK has no runtime dependencies. It uses the [existing plugin contract](../../docs/PLUGINS.md) for persistence through the calling plugin.

## Recorded frames

Use `replay(frames.length, kept)` for a nonempty recording. Read `index`, `canUndo` and `canRedo` to draw the selected frame and enable controls. Call `undo()`, `redo()` or `reset()` to navigate. The saved shape is `{ step: number }`. Invalid positions start at zero. See [Poker](../../plugins/poker/src/lesson-table.ts) for a graded view and public tutor description.

## Controls in a plugin frame

Import `controlStyles`, `quantity`, `toggle` and `timeline` from `@openmente/simulation-sdk/controls`.
Include `controlStyles` once in the frame stylesheet. Controls inherit the frame’s text color
and color scheme. Set `--sim-accent` for the range, the switch and Play, and with
it `--sim-on-accent`, a color that reads on it, for what is drawn over it.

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

## Sampling

`randomStream(seed)` gives a repeatable stream of draws from an unsigned 32-bit seed. Pass its
`snapshot()` back to `randomStream` to go on from there. `sample(random, population, count)`
from `@openmente/simulation-sdk/math` draws without replacement from a copy. Equal values at different positions can both
appear.

```ts
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";

const cards = sample(randomStream(42).next, deck, 5);
```

**Use it for public data only.** The stream can be predicted: never use it for hidden hands, future answers or grading keys.

## Worker-side grading

Import `@openmente/simulation-sdk/grading` in a plugin worker. The package exports this
entry point only under the Node condition. A standard browser build fails if a frame imports
it. Keep the exercise key, accepted answers and solution in the worker. The browser receives
the public block and submits the learner's response through `openmente.give`. See the
[plugin contract](../../docs/PLUGINS.md) and [Poker worker](../../plugins/poker/src/answer.ts).

The plugin parses the response and checks whether an action is legal. A score from 0 to 1
measures credit. Return `null` for a response that cannot be graded. Invalid grading rules
throw. Pass only `{ score, feedback }` to the host after submission. OpenMente applies its
own correctness threshold of 0.8.

```ts
import { numeric } from "@openmente/simulation-sdk/grading";

const score = numeric(measuredSpeed, 5, 0.05);
return score === null ? null : { score, feedback };
```

- `numeric` compares finite numbers with an inclusive absolute tolerance in the answer's units.
  The default is exact equality. Normalize percentages and units before calling it.
- `oneOf` accepts any listed canonical ID. Normalize aliases in the plugin. A well-formed
  unlisted ID scores zero. Do any legality checks before scoring.

## Figures and tables

Import `figureAt`, `dataTable` and `tableStyles` from `@openmente/simulation-sdk/figures`.
The plugin supplies its own FigureFactory renderer. Both the worker and the live frame
can use the same adapters to produce the picture, description and measurements.

```ts
const { view, still } = figureAt(publicFrames, cursor.index, {
  draw: frame => figures.renderFigure(frame.script),
  project: frame => frame.readings,
  describe: readings => readings.map(r => r.name + " " + r.value).join(", "),
});
```

Return `still` from the worker's still handler. Use `still.svg` for the drawing and
`still.words` when saving the selected step. Each adapter receives only the selected frame.
Supply public, immutable frames and trusted renderer output. A script that embeds a complete
replay could include later steps in the SVG even when they are hidden. The
[Poker adapter](../../plugins/poker/src/table.ts) gives the renderer one frame at a time.
Its shared loading picture shows the opening deal. The learner's own saved cursor selects
the live view when the plugin opens.

In the browser, include `tableStyles` in the frame stylesheet. Create the table once,
append its `element` and call `update` with the current measurements after each change.

```ts
const readings = dataTable<{ name: string; value: number }>("Measurements", [
  { label: "Sensor", value: row => row.name },
  { label: "Speed (m/s)", value: row => row.value, bars: true },
]);
root.append(readings.element);
readings.update(view);
```

Labels and cells render as text. Numeric cells require finite values. Bars require
nonnegative values and scale to the largest value in the current column. The table
keeps exact values available as text even when colors or backgrounds are disabled.
