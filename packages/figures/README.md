# Figures

A drawing engine for models. A model writes a small JSON spec that says **what** is in a figure; the engine decides
where everything goes and how it looks, and gives back an SVG and notes on what a second look would catch.

- Diagrams: `architecture`, `state`, `flow`, `sequence`.
- Charts: `bar`, `line`, `area`, `scatter`, `pie`, `donut`, `histogram`, `plot`.
- Illustrations: `illustration`, a labelled picture of a thing built from rough shapes with a material each.
- 3D: `solid`, shaded solids placed by size and relation, with dimensions, vectors, cut-aways, three views and nets.
- Any of them can be played in steps.

No runtime dependencies. Nothing in a spec is run or becomes markup: it is parsed as JSON, validated against closed
lists and hard limits, and all text is escaped.

Every input is bounded. A spec is at most 200,000 characters, as text or as a value. One render has one budget of
work and of output: a figure's steps are drawn as eight panels at most (six of a 3D figure), a crowded 3D scene is
shaded more coarsely, and no figure is more than 3 MB of SVG. `node scripts/worst.ts` times the costliest specs the
limits allow.

**Messages are text.** Errors, warnings and notes quote the spec (a key, an id, a label, cut to 40 characters).
Show them as text, never as HTML, and do not hand them to anything that interprets them.

## Use

```ts
import { renderFigure, needsRevision, FIGURES_HELP } from "./src/index.ts";

const result = renderFigure(`{"version": 1, "type": "flow",
  "nodes": [{"id": "a", "label": "Start", "kind": "start"}, {"id": "b", "label": "Done", "kind": "end"}],
  "edges": [{"from": "a", "to": "b"}]}`);

if (result.ok) {
  result.svg; // the picture
  result.mustFix; // what makes it wrong to show as it is
  result.advice; // what could be better
} else {
  result.errors; // why the spec was refused
}
needsRevision(result); // whether to ask the writer again, once
```

- `renderFigure(spec, options)` takes JSON text or the parsed value, and never throws on a bad spec.
- `FIGURES_HELP` is what a model is given before it draws ([`HELP.md`](HELP.md), under 7,000 characters);
  `FIGURES_BRIEF` is a few lines for a prompt that only needs to say drawing is possible.
- `normalise(spec)` gives the spec in the format's own strict form; `checkSpec(value)` checks one against the
  schema; `FIGURE_SCHEMA` is the schema.
- `mount(element, figure)` from `runtime/mount.ts` shows a figure in a page, plays its steps and lets a 3D one be
  turned. `figure` is a result of `renderFigure`, or a spec (text is always read as a spec). SVG as text is never
  mounted: the player takes only what the engine wrote, checks it against the list of elements and attributes
  the engine writes, and refuses anything else whole.
- Options: `maxWidth`, `theme` (`light`, `dark`), `step`, `stepsAsPanels`, `id`, and `print` for paper: a figure
  drawn with nothing a PDF converter commonly drops (no filter, no `paint-order`).

## The format, and what may change

The format is **version 1** and is fixed: [`SPEC.md`](SPEC.md) lists every key and every name, and
[`schema/figure.v1.schema.json`](schema/figure.v1.schema.json) is its JSON Schema (draft 2020-12).

A spec may say `"version": 1`; one that says nothing is version 1.

**The compatibility rule.** Within version 1 the format only grows: a new type, a new optional key, a new name in a
closed list, a limit that is raised. A spec that is valid stays valid and keeps its meaning, and what it draws
changes only by polish. Anything that breaks that (a key or a name removed or renamed, a meaning, a unit or a
default changed, a reference form changed) is version 2, which a version 1 reader refuses with a message that says
which versions it reads.

Frozen in version 1: the type names; the key names; the shape of every value; the members of every closed list; ids
(letters, digits, `_` and `-`); the ways one thing names another (`"from>to"`, `"id.top"`, `"id.+-+"`); the 0–100 box of an illustration, with y down;
the axes of a 3D figure (x toward the viewer, y to the right, z up); angles in degrees, anticlockwise; the defaults.

The reader is lenient where the schema is strict: it reads other spellings, mends common slips in the JSON, ignores
a key it does not know and leaves out what it cannot read. `normalise` gives the strict form of what it read: the one
reader writes it down as it reads, so the strict form draws exactly the same picture. The other spellings are a
convenience outside the contract; [`SPEC.md`](SPEC.md) says what is guaranteed.

A copy of the schema is a snapshot: the schema grows with the format, so a host must not use an old copy to turn a
spec down. Warnings never call for another round with the writer; only a refusal or a must-fix does.

## Checking an implementation

[`conformance/`](conformance) holds every example, every spec a model wrote in the live runs, and cases written to
be wrong in one way, each with what is expected of it. [`CONFORMANCE.md`](CONFORMANCE.md) says how to run it.

## Working on it

```
pnpm test          unit tests, the schema against the reader, the conformance suite
pnpm typecheck
pnpm bench         median draw time of every example
pnpm mount-test    the player in a real browser
pnpm run help      writes src/help.ts from HELP.md (plain `pnpm help` is pnpm's own)
pnpm run schema    writes schema/figure.v1.schema.json from the format's tables
pnpm run spec      writes the tables of SPEC.md
pnpm conformance   runs the suite; `-- --write` records a change that is meant
```
