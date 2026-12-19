# Drawing baseline, 2026-12-19

> The drawing track this baseline was written for (DW1–DW9, D160) was replaced the same day by the figures engine
> track (FE1–FE9, D161). The numbers and pictures here stand: FE7 judges against them, and
> [`figures-live-2026-12-19.md`](figures-live-2026-12-19.md) is the new engine's first run of the same prompts.

The numbers the drawing track ([`PLAN.md`](../../PLAN.md), rows DW1–DW9; [`DESIGN.md`](../DESIGN.md), D160) starts
from. The question: asked for a picture of almost anything in a lesson, how good is what the tutor draws today, and
what does it cost?

**How it was run.** The tutor was asked for 12 pictures, one a call, with the app's default recommended model. Each
request was built the way the tutor's real request is built, with the whole sketch help in it. The pictures were
drawn by the app's own renderer and judged by eye. Each picture's sketch source and its still are in
[`drawing-baseline-2026-12-19/`](drawing-baseline-2026-12-19/) (`1-neuron.sketch`, `1-neuron.svg`, …), for DW9 to judge
against. The model's replies aren't kept.

## Cost

| | Total (12 pictures) | A picture |
|---|---|---|
| Input tokens | 65,315 | about 5,440 (a call) |
| Output tokens | 13,214 | about 1,100 |
| Cost | $0.56 | about $0.047 |
| Time | | about 10 s |

## The pictures

All 12 produced a picture. 3 were good.

| # | Asked for | Drawn | Good | Noted |
|---|---|---|---|---|
| 1 | A neuron | yes | no | A circle, a straight line with four pills, stick dendrites; three labels overlap each other and the cell body; uses a third of the card; the biology library's neuron wasn't used |
| 2 | An erupting volcano, cut through | yes | no | The best likeness (cone, conduit, chamber, ash, lava) but flat: one pale fill, strata as two dashed lines; a label wider than its shape, others over the cone's edges |
| 3 | A heart with its blood flow | yes | no | Six labelled boxes with arrows, not a heart; boxes overlap, curved links cut through boxes, link labels far from their arrows; one line unread (a closed `flow` loop) |
| 4 | A plant cell | yes | yes | The tidiest; rounded rectangles and ellipses with no organelle detail; three labels struck through by their own arrows |
| 5 | The water cycle | yes | no | Reads as the cycle but crude: a five-point polygon for land, an ellipse for the cloud, a box for the ocean; three of four labels struck by arrows or edges |
| 6 | A four-stroke engine | yes | no | The weakest still: a three-sided box and a piston; all the teaching is in one cylinder's motion |
| 7 | The Earth's layers | yes | no | Concentric circles; four long labels run back over the globe and each other's leaders; the tints are nearly the same; no cut-away wedge |
| 8 | A suspension bridge with its forces | yes | no | Recognisable (curved cable, hangers, towers); tension arrows drawn on the members in the same colour, nearly invisible; two labels struck through |
| 9 | A transformer network | yes | no | A generic five-box flowchart; a box lost to escaped quotes; a label written with its placement on the shape's line landed on another label |
| 10 | A block on a ramp | yes | yes | Correct and clear; a rotated block written as four hand-computed corners; one label touches its arrowhead |
| 11 | A water molecule's polarity | yes | yes | Correct and readable; lone pairs as bullet characters; the chemistry library's bent shape wasn't used |
| 12 | The Silk Road's route | yes | no | A smooth route through dots but no map (no coastlines or land); city labels collide |

## Findings

1. **Labels are the largest failure** (10 of 12). The model writes `text "…" at (x, y)` with coordinates it guesses
   and builds leader lines by hand. Labels print over shapes, lines and each other. Free text gets no help keeping
   clear of anything. → DW1
2. **No filled organic shapes.** `curve` is an open stroke and `poly` has straight edges. A cloud became an ellipse,
   land a five-point polygon, the heart six boxes. → DW3
3. **No shading, texture or depth.** One pale flat fill a shape. → DW4
4. **No cut-aways, sectors or clipping.** The Earth wanted a wedge cut out; the volcano a filled underground. → DW3
5. **Static shapes can't be turned or anchored**, so the model works out coordinates by hand. It never used `perp`,
   `polar`, `let`, `def` or `repeat`; the ramp's turned block was four corners worked out by hand. → DW3
6. **Libraries unused.** No sketch had a `use` line, even where a library matched (neuron, cell, bent molecule).
   → DW7
7. **Small canvas, small picture.** Every sketch stayed near `size 200 120` and was drawn in the middle third of its
   card. → DW2
8. **Motion carries meaning the still loses** (the engine). There are no panels for states side by side; the still
   and print show almost nothing. → DW5
9. **Silent slips in the language.** Escaped quotes in a label dropped a shape and every line that named it;
   placement written on a shape's line was dropped; a closed `flow` loop was refused. → DW6

## Drawing speed and size

The gallery of the sketch package, timed on main at `b040378e` on 2026-12-19 with the package's bench
(`packages/sketch/scripts/bench.ts`; it comes with SK14, #468, and was run against main's source):

| | The whole gallery |
|---|---|
| Layout (`read`) | 2.17 ms |
| Draw (`still`) | 0.91 ms |
| SVG | 105,198 bytes |
| Elements | 1,383 |

The times are one machine's. To compare, run the bench on the pinned commit and on the branch, on the same machine.
D160's rule 4 says what must stay at or below these, and what is exempt.

## What the track is measured against

DW9 runs the same 12 prompts again, once, after the track's last feature ($0.56 a run at this cost, before the
judge's calls). A model is given each pair of pictures, the baseline's and the new one, unlabelled and in random
order, with a written rubric: likeness to the subject, labels readable and attached, nothing overlapping or cut off,
use of the card, depth and polish. The project's owner looks at the 12 pairs as well. It is done when:

- at least 10 of 12 pictures are judged clearly better than these;
- no picture has overlapping labels;
- a picture costs no more than about $0.047, retries included;
- the bench meets D160's rule 4 against the pinned commit.
