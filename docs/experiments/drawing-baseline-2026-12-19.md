# Drawing baseline, 2026-12-19

The numbers the drawing track ([`PLAN.md`](../../PLAN.md), rows DW1–DW9; [`DESIGN.md`](../DESIGN.md), D160) starts
from. The question: asked for a picture of almost anything in a lesson, how good is what the tutor draws today, and
what does it cost?

**How it was run.** The tutor was asked for 12 pictures, one a call, with the app's default recommended model. Each
request was built the way the tutor's real request is built, with the whole sketch help in it. The pictures were
drawn by the app's own renderer and judged by eye. The pictures and the model's replies aren't kept here.

## Cost

| | Total (12 pictures) | A picture |
|---|---|---|
| Input tokens | 65,315 | about 5,440 (a call) |
| Output tokens | 13,214 | about 1,100 |
| Cost | $0.56 | about $0.046 |
| Time | | about 10 s |

## The pictures

All 12 produced a picture. 3 were good. "Noted" has only what was written down for that picture; the findings below
say how many pictures each fault was seen in.

| # | Asked for | Drawn | Good | Noted |
|---|---|---|---|---|
| 1 | A neuron | yes | no | The biology library had a matching shape; no `use` was written |
| 2 | An erupting volcano, cut through | yes | no | Wanted its underground filled; nothing to fill it with |
| 3 | A heart with its blood flow | yes | no | The heart became six boxes |
| 4 | A plant cell | yes | yes | A library matched; no `use` was written |
| 5 | The water cycle | yes | no | |
| 6 | A four-stroke engine | yes | no | Motion carried the meaning; the still shows almost nothing |
| 7 | The Earth's layers | yes | no | Wanted a wedge cut out; nothing to cut with |
| 8 | A suspension bridge with its forces | yes | no | |
| 9 | A transformer network | yes | no | |
| 10 | A block on a ramp | yes | yes | |
| 11 | A water molecule's polarity | yes | yes | The chemistry library has a bent molecule; no `use` was written |
| 12 | The Silk Road's route | yes | no | |

## Findings

1. **Labels are the largest failure** (10 of 12). The model writes `text "…" at (x, y)` with coordinates it guesses
   and builds leader lines by hand. Labels print over shapes, lines and each other. Free text gets no help keeping
   clear of anything. → DW1
2. **No filled organic shapes.** `curve` is an open stroke and `poly` has straight edges. A cloud became an ellipse,
   land a five-point polygon, the heart six boxes. → DW3
3. **No shading, texture or depth.** One pale flat fill a shape. → DW4
4. **No cut-aways, sectors or clipping.** The Earth wanted a wedge cut out; the volcano a filled underground. → DW3
5. **Static shapes can't be turned or anchored**, so the model works out coordinates by hand. It never used `perp`,
   `polar`, `let`, `def` or `repeat`. → DW1, DW7
6. **Libraries unused.** No sketch had a `use` line, even where a library matched (neuron, cell, bent molecule).
   → DW7
7. **Small canvas, small picture.** Every sketch stayed near `size 200 120` and was drawn in the middle third of its
   card. → DW2
8. **Motion carries meaning the still loses** (the engine). There are no panels for states side by side; the still
   and print show almost nothing. → DW5
9. **Silent slips in the language.** Escaped quotes in a label dropped a shape and every line that named it;
   placement written on a shape's line was dropped; a closed `flow` loop was refused. → DW6

## What the track is measured against

DW9 runs the same 12 prompts again, once, after the track's last feature. It is done when:

- at least 10 of 12 pictures are judged clearly better than these, blind, side by side;
- no picture has overlapping labels;
- a picture costs no more than about $0.046;
- the gallery's draw time and bytes are no more than main's.
