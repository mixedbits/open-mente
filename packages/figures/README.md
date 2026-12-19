# Figures

Draw a figure as one JSON object with a `type`. Say **what** is in it; never give colours, fonts or sizes.
Every type takes `title`, `subtitle`, `caption`. Labels are plain text, a few words (a figure is shown about
680 px wide); ids are short and unique.

## Diagrams: `architecture`, `state`, `flow`

```json
{"type":"architecture",
 "nodes":[{"id":"lb","label":"Load balancer","kind":"loadbalancer"},
          {"id":"api","label":"API","detail":"3 pods","kind":"service","group":"vpc"},
          {"id":"db","label":"Postgres","kind":"database","group":"vpc"}],
 "groups":[{"id":"vpc","label":"VPC"}],
 "edges":[{"from":"lb","to":"api","label":"HTTPS"},{"from":"api","to":"db","style":"async"}]}
```

- `nodes`: `id`, `label`, `detail`, `kind`, `group`.
- Architecture `kind`: user, client, mobile, cdn, loadbalancer, gateway, service, api, function, worker, queue, cache,
  database, storage, search, auth, external, monitor, mail, scheduler, model, file.
- Flow `kind`: start, end, decision, io.
- State: an edge from `"*"` marks the initial state, one to `"*"` a final one; from a state to itself, a loop.
- `groups`: `id`, `label`, `parent`. An edge may name a group.
- `edges`: `from`, `to`, `label`, `style` (`async`, `data`), `arrows` (`both`, `none`).
- Leave `direction` (`right`, `down`) out unless it matters.

## `sequence`

```json
{"type":"sequence","participants":[{"id":"u","label":"User","kind":"user"},{"id":"api","label":"API"}],
 "messages":[{"from":"u","to":"api","label":"POST /login"},{"note":"Checks the password","over":["api"]},
             {"from":"api","to":"u","label":"200 OK","kind":"reply"}]}
```

Message `kind`: `sync` (default), `reply` (dashed), `async`. Keep names and messages short.

## Charts: `bar`, `line`, `area`, `scatter`, `pie`, `donut`, `histogram`, `plot`

All take `source`, `xLabel`, `yLabel`, `unit` (`"%"`, `"$"`). At most 6 series.

```json
{"type":"bar","unit":"$","x":["Q1","Q2"],"stacked":false,
 "series":[{"name":"2024","values":[120,150]},{"name":"2025","values":[140,180]}]}
```

- `bar`, `line`, `area`: `x` (names, or numbers for line/area) and `series[].values`. `null` leaves a gap.
- `scatter`: `series[].points` as `[x, y]`; `"trend": true` fits a line.
- `pie`, `donut`: `"slices":[{"label":"A","value":3}]`.
- `histogram`: `"values":[…]`, `bins`.
- `plot`: `"functions":[{"label":"sin x","expr":"sin(x)"}]`, `"domain":[-6,6]`, `"range"`. Use `x`, `pi`,
  `e`, `+ - * / ^`, sin, cos, tan, exp, ln, log, sqrt, abs.

## Illustrations: `figure`

A picture of a thing: its parts and roughly where. x runs 0–100 left to right, y down. Later
parts cover earlier ones.

```json
{"type":"figure","parts":[
{"rect":[0,0,100,30],"material":"air"},
{"band":[[[0,28],[50,30],[100,27]],[[0,70],[100,70]]],"material":"rock","cut":true,"label":"Rock"},
{"id":"pool","ellipse":[50,60,24,7],"material":"magma","label":"Magma","note":"heats the water"},
{"tube":[[50,56],[48,40],[50,29]],"width":[5,3],"material":"water","label":"Vent"},
{"ellipse":[0,0,2.4,1.6],"rot":20,"material":"vapour","repeat":{"along":[[50,24],[47,14],[52,4]],"count":4},"label":"Steam"}],
"flows":[{"path":[[30,34],[34,50],[44,56]],"color":["blue","red"],"label":"Water sinks"}]}
```

**Part:** one shape and a `material`; optional `id`, `label`, `note`, `in` (id it is clipped inside),
`fuse` (id it joins as one body), `cut: true` (a sectioned face), `repeat`.

- `"blob": [[x,y],…]` smooth outline; `"poly"` straight-edged
- `"path": "M… C… Z"` (M L H V C Q Z)
- `"ellipse": [cx,cy,rx,ry]` with `"rot": degrees`; `"rect": [x,y,w,h]` with `"r": radius`
- `"capsule": [x1,y1,x2,y2]` with `width`; `"ring": [cx,cy,outer,inner]`
- `"sector": [cx,cy,r,fromDeg,toDeg]` with `inner` (0° is right, 90° up)
- `"band": [topPoints, bottomPoints]`
- `"tube": [[x,y],…]` with `width` (or `[start,end]` to taper)
- `"link": [a,b]` with `width`: a rod kept on both ends as steps move them. An end: `"id"`, `"id.left"` (right, top,
  bottom) or `[x,y]`. `"coils": n`: a spring. Move both ends to agree, or it stretches.
- `"tree": [x,y]` with `angle`, `length`, `depth` (1–5), `spread`, `width`

A shape's array holds numbers only; `rot`, `r`, `width`, `inner` are keys beside it: `{"ellipse":[40,30,6,3],"rot":30}`.

`repeat`: `{"along": [[x,y],…], "count": n}` copies along a path; `{"inside": id, "count": n}` scatters in a part.
Draw the repeated shape around `[0,0]`.

Materials: rock, bedrock, soil, humus, sand, clay, magma, lava, fire, water, ice, air, cloud, ash, metal, steel, glass,
wood, leaf, stem, tissue, muscle, bone, fat, membrane, fluid, vapour, red, orange, yellow, green, lime, teal, blue,
sky, purple, pink, brown, grey, white, dark.

**Flow:** `{"path": [[x,y],…], "color": name or [from,to], "label", "note"}`: a bold arrow along a smooth path, at
least 15 units long, kept off labelled parts. Colours: red, blue, orange, yellow, green, teal, purple,
grey, dark, white.

**Panels:** `"panels": [{"title", "note", "parts", "flows"}, …]` draws stages as (a), (b), …; the figure's
own `parts` appear in each.

Label what matters (6–12). Maps are not a strength: use blobs, a flow.

## 3D: `solid`

x comes toward the viewer, y runs to the right, z is up; the front view looks along x.

```json
{"type":"solid","solids":[{"id":"c","cylinder":[2,4],"ghost":true},{"cone":[2,4],"in":"c","label":"Cone"}],
 "dims":[{"of":"c","measure":"h","label":"h"}]}
```

- `box` [w,d,h] (w along x), `sphere`, `hemisphere` r, `cylinder`, `cone` [r,h], `frustum` [r1,r2,h], `prism`,
  `pyramid` [sides,edge,h], `wedge` [run,rise,depth], `plane` [w,d] or corners, `revolve` [[r,z],…], `extrude`
  [[x,y],…] + `height` (up z; `"axis":"x"` stands the outline up, facing front).
- Place by `at` [x,y,z] or `on`, `beside`, `in` an id. A rod: `{"cylinder":0.1,"from":"c","to":"h1"}`. Also
  `material`, `ghost`, `label`, `note`.
- A sphere is its outermost layer; `cut` (octant, quarter, half) shows `layers` [{r, material, label}] inside.
- A point: [x,y,z], `"id"`, or `"id.+-+"` (corner by sign of x, y, z; 0 = middle).
- `vectors` {from, to | dir, length, color} (dir: [x,y,z], up, down, normal, uphill), `lines` {from, to, dashed},
  `points` {at}, `angles` {at, from, to}, `dims` {of, measure: r|d|h|w|l} or {from, to}: each with `label`, `id`.
- `axes`, `hidden` (dash far edges), `net`: true; `"views": "three"`. Leave `view` (front, side, top, above,
  low) out unless needed: the engine turns the camera.

## Steps (any type)

`"steps":[{"caption":"Cache hit","run":["api>cache","cache>api"]}]` plays a figure in steps. A step names
ids: `show` (hidden till then), `hide`, `focus` (the rest dims), `run` (travels an edge,
message, flow or vector). An edge is `"from>to"`, a message its number, a series its name. Parts and solids also
`"move":{"id":[dx,dy]}` (from where drawn; a solid [dx,dy,dz]), `"turn":{"id":degrees}`, `"grow":{"id":factor}`;
parts `"set":{"id":"material"}`; in 3D `"view":"top"` turns the camera. `"animate":true` alone reveals it in
order.
