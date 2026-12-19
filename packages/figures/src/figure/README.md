# Figure spec

Write one JSON object. Say **what the parts are and roughly where**; the engine shades them and places every label. Never position a label.

**Space.** x runs 0–100 left to right, y runs down in the same unit. The drawing is framed to what you draw. Later parts cover earlier ones.

**Figure:** `title`, `caption`, `labels` (`"both"` default, `"left"`, `"right"`), `parts`, `flows`, and optionally `panels`.

**Part:** one shape and a `material`; optionally `id`, `label`, `note` (a line under the label), `in` (id of a part it is clipped inside), `fuse` (id of a part it merges with into one body), `cut: true` (a flat sectioned face), `shade`, `texture`, `repeat`.

Shapes:
- `"blob": [[x,y],…]` smooth closed outline through 3–64 points
- `"poly": [[x,y],…]` straight-edged outline
- `"path": "M… C… Z"` outline as path data (M L H V C Q Z)
- `"ellipse": [cx,cy,rx,ry]` (omit `ry` for a circle; `rot` degrees)
- `"rect": [x,y,w,h]` (`r` corner radius)
- `"capsule": [x1,y1,x2,y2]`, `width` (round ends reach half the width past each point)
- `"ring": [cx,cy,outer,inner]`
- `"sector": [cx,cy,r,fromDeg,toDeg]` (`inner`; 0° is right, 90° up)
- `"band": [topPoints, bottomPoints]` the region between two curves
- `"tube": [[x,y],…]`, `width` (a number, or `[start,end]` to taper)
- `"tree": [x,y]`, `angle`, `length`, `depth` (1–5), `spread`, `width`, `seed` — branches growing from a point

`repeat`: `{"along": [[x,y],…], "count": n}` puts copies along a path (`"turn": false` keeps them upright); `{"inside": id, "count": n, "turn": true}` scatters up to n copies inside a part, clear of each other and of parts `in` it. Draw a repeated shape around `[0,0]`.

Materials: rock, bedrock, soil, humus, sand, clay, magma, lava, fire, water, ice, air, cloud, ash, metal, steel, glass, wood, leaf, stem, tissue, muscle, bone, fat, membrane, fluid, vapour, red, orange, yellow, green, lime, teal, blue, sky, purple, pink, brown, grey, white, dark.
`shade`: round, soft, flat, sphere, glow. `texture`: none, strata, stipple, ripples, cells, hatch, speckle, bubbles. Materials have good defaults; override rarely.

**Flow:** `{"path": [[x,y],…], "color": name or [from,to], "label", "note", "width"}` — a bold arrow along a smooth path; labelled flows are numbered. Colours: red, blue, orange, yellow, green, teal, purple, grey, dark, white.

**Panels:** `"panels": [{"title", "note", "parts", "flows"}, …]` draws stages side by side as (a), (b), …; the figure's own `parts` appear in every panel.

Label what matters (6–12 labels). Big forms first, details after.

```json
{"title":"A hot spring","parts":[
{"rect":[0,0,100,30],"material":"air"},
{"id":"ground","band":[[[0,28],[50,30],[100,27]],[[0,70],[100,70]]],"material":"rock","cut":true,"label":"Rock"},
{"id":"pool","ellipse":[50,60,24,7],"material":"magma","label":"Magma","note":"heats the water"},
{"tube":[[50,56],[48,40],[50,29]],"width":[5,3],"material":"water","label":"Vent"},
{"ellipse":[0,0,2.4,1.6],"material":"vapour","repeat":{"along":[[50,24],[47,14],[52,4]],"count":4},"label":"Steam"}],
"flows":[{"path":[[30,34],[34,50],[44,56]],"color":["blue","red"],"label":"Water sinks and heats"}]}
```
