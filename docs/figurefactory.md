# FigureFactory: how a model and a host use it

FigureFactory is the figures engine ([`DESIGN.md`](DESIGN.md), D161 and D162; [`PLAN.md`](../PLAN.md), rows FE1–FE16).
OpenMente pins the gateway and web player to [FigureFactory at `cc62ada`](https://github.com/mixedbits/figure-factory/tree/cc62ada8556af62faecf295b1b8cac7c9404eef2), after v0.3.0.
Tutors write [FigureScript](https://github.com/mixedbits/figure-factory/blob/cc62ada8556af62faecf295b1b8cac7c9404eef2/docs/figurescript.md)
inside a `figure` fence. Lesson JSON carries a section’s `figure` as an array of script lines.
The gateway validates those lines and writes the fence. Saved v1 JSON figures still render.

## The idea

The model writes a short script that says what is in the picture. The engine decides where everything goes and how
it looks, and gives back a picture and notes. For diagrams and charts the model writes no coordinates, colors, fonts
or sizes. For illustrations it gives rough outlines in a 0–100 box and a material name; for solids, sizes and a
material.

Everything runs on the user's computer. There is no hosted service, and no drawing leaves the machine.

## A spec

```figure
flow "Password reset"
node start "Reset requested" kind=start
node known "Email on file?" kind=decision
node send "Send reset link"
node stop Stop kind=end
edge start known
edge known send yes
edge known stop no
```

A spec's `type` names its kind. Kinds: diagrams (`architecture`, `state`, `flow`, `sequence`), charts (`bar`, `line`,
`area`, `scatter`, `pie`, `donut`, `histogram`, `plot`), illustrations (`illustration`), molecules (`molecule`) and 3D (`solid`). Any kind can have
steps.

What comes back:

- the picture: an SVG, or a PNG where the host needs one;
- notes, in two lists: **must-fix** (the picture is wrong or unreadable) and **advice** (it could be better);
- for a spec that is refused (it can't be read or drawn): notes that say why, and no picture.

Ask the model again once, when there is a must-fix note or the spec was refused, and not otherwise. Give it the
notes, and the picture if there is one and it can read images.

## Using FigureScript in an app

OpenMente reads a fenced `figure` block in tutor text. For example, a tutor can write

````
```figure
flow
node a Water
node b Steam
edge a b
```
````

The same drawing in a structured lesson section uses the field
`"figure": ["flow", "node a Water", "node b Steam", "edge a b"]`.
OpenMente limits each drawing to 20,000 characters. Corrections pass through the engine
before insertion into Markdown. Keep prose outside the figure.

For a direct integration, pass the script to `renderFigure` and mount the result with
`figurefactory/mount`. For MCP, see the [server guide](https://github.com/mixedbits/figure-factory/tree/cc62ada8556af62faecf295b1b8cac7c9404eef2/packages/mcp).
The server provides `figure_help` for syntax and `draw` for rendering.

## Instructions for the model

OpenMente includes the engine’s `FIGURES_BRIEF` in tutor instructions and sends
`FIGURES_HELP` when the learner asks for a drawing. A lesson gets `helpForKinds` for its
subject. A visual review gets the help for the figure’s own kind and subject guidance when
available, and answers with the lines to change (`editLines`). A diagram, sequence or chart
drawn without a note isn’t reviewed (`LAID_OUT_KINDS`).

## SVG, PNG, motion and 3D

- The core gives SVG and has no runtime dependencies.
- PNG comes from an optional rasterizer package. Install it where the host shows images as PNG, as most harnesses do
  for a tool's result.
- Steps, motion and turning a solid need a live page. A host with a web view mounts the player on an element. Any
  other host gets the still: the last step, or the steps as lettered panels.

## The format's version

A spec carries `"version": 1`; a spec without one is read as v1. Within v1, changes only add: a new kind, a new
optional key, a new value in a list. A spec that is valid stays valid and means the same. A breaking change is v2, and
a v1 engine refuses a v2 spec with a message that says so.

## Safety

- A spec is data. It is parsed as FigureScript or JSON, validated and never run. Nothing in it becomes markup: all text is escaped,
  and there is no raw SVG, HTML or CSS from a spec.
- Hard limits on size and work hold for every input.
- The server and the command-line tool make no network request, and write only where they are told.
- Treat a spec from a model as untrusted, as the engine does. Don't pass the model's text to anything else that
  interprets it.
