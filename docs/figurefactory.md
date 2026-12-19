# FigureFactory: how a model and a host use it

FigureFactory is the figures engine ([`DESIGN.md`](DESIGN.md), D161 and D162; [`PLAN.md`](../PLAN.md), rows FE1–FE16).
It lives in its own repository, [mixedbits/figurefactory](https://github.com/mixedbits/figurefactory). This page is
for someone who wants a model to draw with it from their own program.

**Status (2026-12-19): planned.** The repository is empty and nothing is published. The names below (`draw`,
`draw_figure`, `render`, the package name `figurefactory`) are the plan's; each is fixed by the row that builds it.

## The idea

The model writes a small JSON spec that says what is in the picture. The engine decides where everything goes and how
it looks, and gives back a picture and notes. The model never writes coordinates for a diagram, and never colours,
fonts or sizes.

Everything runs on the user's computer. There is no hosted service, and no drawing leaves the machine.

## A spec

```json
{
  "version": 1,
  "type": "flow",
  "title": "Password reset",
  "nodes": [
    { "id": "start", "label": "Reset requested", "kind": "start" },
    { "id": "known", "label": "Email on file?", "kind": "decision" },
    { "id": "send", "label": "Send reset link" },
    { "id": "stop", "label": "Stop", "kind": "end" }
  ],
  "edges": [
    { "from": "start", "to": "known" },
    { "from": "known", "to": "send", "label": "yes" },
    { "from": "known", "to": "stop", "label": "no" }
  ]
}
```

Kinds: diagrams (`architecture`, `state`, `flow`, `sequence`), charts (`bar`, `line`, `area`, `scatter`, `pie`,
`donut`, `histogram`, `plot`), illustrations (`figure`) and 3D (`solid`). Any kind can have steps.

What comes back:

- the picture: an SVG, or a PNG where the host needs one;
- notes, in two lists: **must-fix** (the picture is wrong or unreadable) and **advice** (it could be better);
- for a spec that can't be drawn: an error that says why, and no picture.

Ask the model again once, and only when there is a must-fix note. Give it the notes, and the picture if it can read
images.

## The five doors

All five lead to the same engine. Pick by what your model and your program can do.

| Door | Use it when | The model does | Your program does |
|---|---|---|---|
| **MCP server** | your harness speaks MCP | calls `draw` with a spec; calls `help` for the kind it wants | starts the local server (stdio, one command) and shows the image `draw` returns |
| **Skill** | your agent loads skills and has a shell | reads the short instructions, then runs the command-line tool | installs the skill folder |
| **Command-line tool** | your agent has a shell | runs `help [kind]`, `check`, `render` | installs the tool; shows the file `render` writes |
| **Tool definition and JSON Schema** | your model has function calling, or a structured-output mode | calls `draw_figure` with a spec, or writes a spec under the schema | declares the function, runs the library on the arguments, returns the notes (and the picture, if the model reads images), shows the picture |
| **Plain text block** | your model has no tools | writes a fenced `figure` block in its reply | finds the block and draws it: with the Markdown plugin (remark, markdown-it), the web component, or the library itself |

In more detail:

- **MCP server.** `draw` takes a spec and returns a PNG image, the notes and the path of the saved file. The model
  sees its own drawing and can revise it. `help` returns the instructions for one kind; `examples` returns example
  specs.
- **Skill.** A folder: short instructions, and the command-line tool. No server.
- **Command-line tool.** `render` reads a spec from a file or stdin and writes an SVG or a PNG. `help` prints the
  brief; `help sequence` prints one kind's instructions. `check` validates a spec and prints the notes.
- **Tool definition and JSON Schema.** A ready-made `draw_figure` function definition, and the JSON Schema of the
  spec. With a constrained-output mode, the schema keeps a small local model to specs that parse.
- **Plain text block.** The host sends the instructions with the request, and the reply holds the spec:

  ````
  ```figure
  {"version": 1, "type": "bar", "x": ["Q1", "Q2"], "series": [{"name": "2025", "values": [140, 180]}]}
  ```
  ````

  OpenMente's tutors draw this way.

## Instructions for the model

The model needs to know the format, and the whole help is about 7,000 characters. Send as little of it as the door
allows:

- With a tool (MCP, function calling): the tool's description is the brief, about 850 characters. The model calls
  `help` with a kind and gets that kind's instructions only.
- With a shell: the same, through `help [kind]`.
- With no tool call: send the brief always, and the whole help with a request that asks for a picture.

## SVG, PNG, motion and 3D

- The core gives SVG and has no runtime dependencies.
- PNG comes from an optional rasteriser package. Install it where the host shows images as PNG, as most harnesses do
  for a tool's result.
- Steps, motion and turning a solid need a live page. A host with a web view mounts the player on an element. Any
  other host gets the still: the last step, or the steps as lettered panels.

## The format's version

A spec carries `"version": 1`; a spec without one is read as v1. Within v1, changes only add: a new kind, a new
optional key, a new value in a list. A spec that is valid stays valid and means the same. A breaking change is v2, and
a v1 engine refuses a v2 spec with a message that says so.

## Safety

- A spec is data. It is parsed as JSON, validated and never run. Nothing in it becomes markup: all text is escaped,
  and there is no raw SVG, HTML or CSS from a spec.
- Hard limits on size and work hold for every input.
- The server and the command-line tool make no network request, and write only where they are told.
- Treat a spec from a model as untrusted, as the engine does. Don't pass the model's text to anything else that
  interprets it.
