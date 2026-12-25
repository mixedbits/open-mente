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

## Numerical tools

Use `@openmente/simulation-sdk/math` in a worker or frame. Each sampler takes a function
that draws from [0, 1). Pass the simulation's random callback or a seeded stream's `next`.

```ts
import { randomStream } from "@openmente/simulation-sdk";
import { monteCarlo, sample, integrate } from "@openmente/simulation-sdk/math";

const stream = randomStream(42);
const result = monteCarlo(stream.next, 10_000, random => {
  const [first, second] = sample(random, ["red", "red", "blue", "blue"], 2);
  return Number(first === second);
});
// Compare result.mean with the exact probability of 1/3.
```

- `sample(random, population, count)` draws without replacement from a copy. Equal
  values at different positions can both appear. The original array stays unchanged.
- `uniform(random, min, max)` draws between increasing bounds. `bernoulli(random, p)`
  returns zero or one. `normal(random, mean, deviation)` takes a positive standard
  deviation and consumes two draws per observation.
- `summarize(values)` and `monteCarlo` return count, min, max, mean, sample variance
  and standard error of the mean. Both uncertainty measures are null for one observation.
  Interpret standard error only for independent trials from the same distribution.
  Summaries and simulations accept 1 to 1,000,000 observations or steps. Apply smaller
  limits in plugins to keep each worker request within its deadline.

### Spring experiment

For a unit mass with spring constant 4, release the mass one unit from equilibrium.
Its exact position is `cos(2t)`. After a quarter period it crosses zero with velocity −2.

```ts
const start = { position: 1, velocity: 0 };
const spring = (x: number) => -4 * x;
const coarse = integrate(start, spring, Math.PI / 4, 16);
const fine = integrate(start, spring, Math.PI / 4, 128);
```

Compare the absolute position errors. The fixed-step velocity Verlet integrator accepts
one-dimensional acceleration that depends on position alone. Use consistent units,
positive elapsed time and an integer step count. Check convergence by reducing the step
size. A finite result alone cannot establish accuracy.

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
import { numeric, oneOf, sequence, weighted } from "@openmente/simulation-sdk/grading";

const score = weighted([
  { weight: 2, score: oneOf(finalState, ["stable", "balanced"]) },
  { weight: 1, score: numeric(measuredSpeed, 5, 0.05) },
  { weight: 1, score: sequence(actions, [["zero", "measure"], ["calibrate", "measure"]]) },
]);
return score === null ? null : { score, feedback };
```

- `numeric` compares finite numbers with an inclusive absolute tolerance in the answer's units.
  The default is exact equality. Normalize percentages and units before calling it.
- `oneOf` accepts any listed canonical ID. Normalize aliases in the plugin. A well-formed
  unlisted ID scores zero. Do any legality checks before scoring.
- `sequence` accepts any complete listed path. Pass `true` as the third argument to award
  the best matching prefix divided by the longer of the two lengths. Extra actions reduce
  credit. Empty responses are ungraded. IDs and actions are 1–128 characters. Use up to
  256 outcomes or 64 paths of up to 256 actions each.
- `weighted` combines up to 256 criteria with positive finite weights. If a part is ungraded,
  the whole response stays ungraded. Choose weights and partial-credit rules in the plugin.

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
