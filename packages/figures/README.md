# Figures

Draw a figure as one JSON object with a `type`. Say **what** is in it; never give colours, fonts or sizes.
Every type takes `title`, `subtitle` and `caption`. Labels are plain text, a few words (a figure is shown about
680 px wide); ids are short and unique.

## Diagrams: `architecture`, `state`, `flow`

```json
{"type":"architecture","title":"Web app",
 "nodes":[{"id":"lb","label":"Load balancer","kind":"loadbalancer"},
          {"id":"api","label":"API","detail":"3 pods","kind":"service","group":"vpc"},
          {"id":"db","label":"Postgres","kind":"database","group":"vpc"}],
 "groups":[{"id":"vpc","label":"VPC"}],
 "edges":[{"from":"lb","to":"api","label":"HTTPS"},{"from":"api","to":"db","style":"async"}]}
```

- `nodes`: `id`, `label`, optional `detail` (a short second line), `kind`, `group`.
- Architecture `kind`: user, client, mobile, cdn, loadbalancer, gateway, service, api, function, worker, queue, cache,
  database, storage, search, auth, external, monitor, mail, scheduler, model, file.
- Flow `kind`: start, end, decision, io; default is a step.
- State: an edge from `"*"` marks the initial state, an edge to `"*"` a final one; an edge from a state to itself
  is a loop.
- `groups`: `id`, `label`, optional `parent`. An edge may name a group.
- `edges`: `from`, `to`, optional `label`, `style` (`async`, `data`), `arrows` (`both`, `none`).
- Leave `direction` (`right`, `down`) out unless it matters: the engine picks what fits.

## `sequence`

```json
{"type":"sequence","participants":[{"id":"u","label":"User","kind":"user"},{"id":"api","label":"API"}],
 "messages":[{"from":"u","to":"api","label":"POST /login"},{"note":"Checks the password","over":["api"]},
             {"from":"api","to":"u","label":"200 OK","kind":"reply"}]}
```

Message `kind`: `sync` (default), `reply` (dashed, ends the call), `async`. Keep names and messages short.

## Charts: `bar`, `line`, `area`, `scatter`, `pie`, `donut`, `histogram`, `plot`

All take `source`, `xLabel`, `yLabel`, `unit` (`"%"`, `"$"`, `"ms"`). At most 6 series.

```json
{"type":"bar","title":"Sales","unit":"$","x":["Q1","Q2"],"stacked":false,
 "series":[{"name":"2024","values":[120,150]},{"name":"2025","values":[140,180]}]}
```

- `bar`, `line`, `area`: `x` (names, or numbers for line/area) and `series[].values`, one per x. `null` leaves a gap.
- `scatter`: `series[].points` as `[x, y]` pairs; `"trend": true` adds a fitted line.
- `pie`, `donut`: `"slices":[{"label":"A","value":3}]`.
- `histogram`: `"values":[…]`, optional `bins`.
- `plot`: `"functions":[{"label":"sin x","expr":"sin(x)"}]`, `"domain":[-6,6]`, optional `"range"`. Use `x`, `pi`,
  `e`, `+ - * / ^`, sin, cos, tan, exp, ln, log, sqrt, abs.

## Illustrations: `figure`

A picture of a thing: a cell, an engine. Say what the parts are and roughly where. x runs 0–100 left to right, y runs down in the same unit. Later parts cover earlier ones.

```json
{"type":"figure","title":"A hot spring","parts":[
{"rect":[0,0,100,30],"material":"air"},
{"band":[[[0,28],[50,30],[100,27]],[[0,70],[100,70]]],"material":"rock","cut":true,"label":"Rock"},
{"id":"pool","ellipse":[50,60,24,7],"material":"magma","label":"Magma","note":"heats the water"},
{"tube":[[50,56],[48,40],[50,29]],"width":[5,3],"material":"water","label":"Vent"},
{"ellipse":[0,0,2.4,1.6],"rot":20,"material":"vapour","repeat":{"along":[[50,24],[47,14],[52,4]],"count":4},"label":"Steam"}],
"flows":[{"path":[[30,34],[34,50],[44,56]],"color":["blue","red"],"label":"Water sinks"}]}
```

**Part:** one shape and a `material`; optional `id`, `label`, `note` (under the label), `in` (id of a part it is
clipped inside), `fuse` (id of a part it joins as one body), `cut: true` (a flat sectioned face), `repeat`.

- `"blob": [[x,y],…]` smooth closed outline, 3–64 points; `"poly"` the same, straight-edged
- `"path": "M… C… Z"` path data (M L H V C Q Z)
- `"ellipse": [cx,cy,rx,ry]` (no `ry` for a circle) with `"rot": degrees`; `"rect": [x,y,w,h]` with `"r": radius`
- `"capsule": [x1,y1,x2,y2]` with `width`; `"ring": [cx,cy,outer,inner]`
- `"sector": [cx,cy,r,fromDeg,toDeg]` with `inner` (0° is right, 90° up)
- `"band": [topPoints, bottomPoints]` the region between two curves
- `"tube": [[x,y],…]` with `width` (or `[start,end]` to taper)
- `"tree": [x,y]` with `angle`, `length`, `depth` (1–5), `spread`, `width`: branches

A shape's array holds numbers only; `rot`, `r`, `width`, `inner` are keys beside it: `{"ellipse":[40,30,6,3],"rot":30}`.

`repeat`: `{"along": [[x,y],…], "count": n}` copies along a path; `{"inside": id, "count": n}` scatters in a part.
Draw a repeated shape around `[0,0]`.

Materials: rock, bedrock, soil, humus, sand, clay, magma, lava, fire, water, ice, air, cloud, ash, metal, steel, glass,
wood, leaf, stem, tissue, muscle, bone, fat, membrane, fluid, vapour, red, orange, yellow, green, lime, teal, blue,
sky, purple, pink, brown, grey, white, dark.

**Flow:** `{"path": [[x,y],…], "color": name or [from,to], "label", "note"}`: a bold arrow along a smooth path, at
least 15 units long, kept off labelled parts. Colours: red, blue, orange, yellow, green, teal, purple,
grey, dark, white.

**Panels:** `"panels": [{"title", "note", "parts", "flows"}, …]` draws stages in a grid as (a), (b), …; the
figure's own `parts` appear in every panel. `"labels": "left"` or `"right"` keeps labels to one side.

Label what matters (6–12). Big forms first, details after. Maps are not a strength: draw a route as land and
sea blobs with a flow.

## Steps (any type)

`"steps":[{"caption":"Cache hit","run":["api>cache","cache>api"]}]` plays a figure step by step (20 at most); the
engine times it. A step names ids: `show` (hidden until then), `hide`, `focus` (the rest dims), `run` (travels an
edge, message or flow). An edge is `"from>to"`, a message its number, a series its name. Parts of a figure also
`"move":{"id":[dx,dy]}` (from where drawn), `"turn":{"id":degrees}`, `"grow":{"id":factor}`, `"set":{"id":"material"}`.
`"animate":true` alone reveals it in a natural order.

## 3D: `solid`

Solids; z is up.

```json
{"type":"solid","solids":[{"id":"c","cylinder":[2,4],"ghost":true},{"cone":[2,4],"in":"c","label":"Cone"}],
 "dims":[{"of":"c","measure":"h","label":"h"}]}
```

- Solids: `box` [w,d,h], `sphere`, `hemisphere` r, `cylinder`, `cone` [r,h], `frustum` [r1,r2,h], `prism`, `pyramid`
  [sides,edge,h], `wedge` [run,rise,depth], `plane` [w,d], `extrude` [[x,y],…] + `height`, `revolve` [[r,z],…].
- Place by `at` [x,y,z] or `on`, `beside`, `in` an id; a rod by `from`, `to`. Also `material`, `ghost`, `label`, `note`.
- Sphere: `cut` (octant, quarter, half), `layers` [{r, material, label}].
- Point: [x,y,z], `"id"`, or `"id.+-+"` (box corner by x, y, z sign; 0 = middle).
- `vectors` {from, to | dir, length, color} (dir: [x,y,z], up, down, normal, uphill), `lines` {from, to, dashed},
  `points` {at}, `angles` {at, from, to}, `dims` {of, measure: r|d|h|w|l} or {from, to}: each with `label`.
- `axes`, `hidden` (dash far edges), `net`: true. `views`: "three".
