# @openmente/sketch

A small drawing language a model writes and code draws: shapes, labels, things placed relative to each other,
links between them, the writer's own shapes, 3D solids and simple motion in steps. It draws SVG, has no
dependencies and needs no framework. Nothing written in a sketch is run or becomes markup.

```sketch
title: A request
user = circle "User"
api = rect "Orders API" fill blue
db = rect "Database" round
row user api db gap 30
user -> api "HTTPS"
api -> db
step: The request travels
flow user -> api -> db
```

## Use it

With no page (a server, a script, an agent):

```ts
import { read, still } from "@openmente/sketch";

const scene = read(text); // never throws; lines it couldn't read are in scene.problems
const { svg, words } = still(scene); // the picture as it ends, and in words
```

In a browser, drawn into an element and set moving:

```ts
import { mount, read } from "@openmente/sketch";

const sketch = mount(element, read(text)); // plays its first step once on screen
sketch.go(1); // plays the second; also show(step), replay(), dispose()
```

From a shell:

```sh
node packages/sketch/bin/sketch.ts help                  # the whole language
node packages/sketch/bin/sketch.ts draw request.sketch > request.svg
```

`draw` reads a file, or stdin when given `-` or nothing; it prints notes on lines it couldn't read to stderr. It exits
1 when nothing could be drawn or the file can't be read, and 2 when the command isn't one of these.

## The language

`SKETCH_HELP` holds all of it, written to be given to a model as is. Print it with `sketch help` above, or:

```ts
import { SKETCH_HELP } from "@openmente/sketch";
```

`SKETCH_BRIEF` is its core, about a fifth as long, for a model told in every turn that it may draw.

The [gallery](gallery/index.html) shows sketches beside their pictures ([sources and SVGs](gallery/)). Run
`pnpm --filter @openmente/sketch gallery` to write it again.

## Libraries

Defs written in the language itself, brought in with one line:

- `use systems`: client, server, service, database, queue, cache, balancer, user, cloud
- `use chemistry`: atoms, bonds, the VSEPR shapes, benzene, reaction arrows
- `use circuits`: resistor, capacitor, inductor, cells, lamp, switch, meters, diode, ground
- `use biology`: a cell and its parts, neuron, DNA, the phases of mitosis, food webs

## Limits

- 20,000 characters, 400 lines, 2,000 statements
- 300 shapes, 60 motions, 20 steps, 30 seconds of motion a step
- repeats of 100, definitions 4 deep
- 40 solids, 1,500 faces
