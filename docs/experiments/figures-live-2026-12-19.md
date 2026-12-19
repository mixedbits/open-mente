# Figures engine, first live test, 2026-12-19

The first live run of the figures engine ([`PLAN.md`](../../PLAN.md), rows FE1–FE9; [`DESIGN.md`](../DESIGN.md),
D161), against [the drawing baseline](drawing-baseline-2026-12-19.md) of the same day. The question: asked for the
same pictures in the same way, how good is what the tutor draws with the new engine, and what does it cost?

*Since this was written* (D162, the same day): the engine is its own project, FigureFactory, in its own repository.
Where this page says FE1, read FE8 and FE10; FE2 and FE3 land in that repository; the rows now run to FE16.

**How it was run.** The tutor was asked for 18 pictures, one a call, each request built the same way as the
baseline's; in place of the sketch help, the request carried the whole figures help (5,494 characters). The 18 are
the baseline's 12 subjects and 6 prompts for diagrams and charts. The model replied with a JSON spec; the engine on
the branch `exp/figures-engine` drew it. The pictures were judged by eye, on a card 680 px wide. Then every picture
got one look-and-revise call: the model was shown its picture with the engine's notes (or its errors, where nothing
was drawn) and asked for the whole improved spec, or "OK". The whole test cost $1.48; that includes one call that
drew nothing (the Silk Road, asked first under a goal about science and engineering, where the tutor kept to its
course; it was asked again under a goal that names history). 34 replies are kept as specs: 18 first shots (two as
unparsed text) and 16 revisions; two revisions were "OK". They are the package's regression tests (FE1). No pictures
and no raw replies are kept here.

## Cost

Means a call. The baseline has the 12 subjects only, so the first column is the one to compare with it.

| | Input tokens | Output tokens | Cost | Time |
|---|---|---|---|---|
| Baseline (the sketch language), 12 subjects | 5,440 | 1,100 | $0.047 | 10 s |
| First shot, the same 12 subjects | 4,748 | 1,796 | $0.051 | 17 s |
| First shot, all 18 | 4,750 | 1,502 | $0.044 | 13.9 s |
| Revision, the same 12 subjects | 7,500 | 1,450 | $0.044 | 13.0 s |
| Revision, all 18 | 7,473 | 1,124 | $0.037 | 10.1 s |

Over the 12 subjects the request is shorter than the baseline's and the reply longer: a JSON spec takes more words
than a sketch. The time is the model's; drawing takes a few milliseconds at most (below). A picture of the 12 with
its revision cost $0.095, twice the baseline's $0.047. A first-shot run of all 18 is about $0.80 (18 at $0.044).

## The pictures

16 of 18 drew first shot; of the baseline's 12 subjects, 10. No picture had labels printed over each other or over
a shape; 10 of the baseline's 12 did.

Good enough to show first shot, by the per-picture verdicts below: 8 of the 12 subjects against the baseline's 3
(the two not drawn, the four-stroke engine and the Silk Road are out), and 4 of the other 6, so 12 of 18. The run's
own summary said 9 and 13; the per-picture record is what counts here.

| # | Asked for | Drew first shot | Good enough to show first shot | Noted |
|---|---|---|---|---|
| 1 | A neuron | yes | yes | Good; every label attached; the cell uses about a third of the card's width |
| 2 | An erupting volcano, cut through | yes | yes | Good: cone with strata, conduit, chamber, ash, lava |
| 3 | A heart with its blood flow | yes | yes | Very good: a heart shape, four chambers, vessels, numbered flows |
| 4 | A plant cell | no | no | The spec didn't parse (the JSON slip below); good after the revise call |
| 5 | The water cycle | yes | yes | Good; rain falls at a slant away from its cloud |
| 6 | A four-stroke engine | yes | no | The right content, but its four panels stacked: 1,837 px tall on the card |
| 7 | The Earth's layers | yes | yes | Good, well shaded; one leader under a flow's badge; no cut-away wedge |
| 8 | A suspension bridge with its forces | yes | yes | Recognisable; one arrow too short to show |
| 9 | A transformer network | yes | yes | Clean but generic, as the baseline's was |
| 10 | A block on a ramp | yes | yes | Correct: block turned to the slope, three forces, the angle |
| 11 | A water molecule's polarity | no | no | The spec didn't parse (the same slip); good after the revise call |
| 12 | The Silk Road's route | yes | no | Not a map: a route over a plain ground, leaders crossing it |
| 13 | A URL shortener's architecture | yes | no | Right content, unreadably wide: 2,142 px, text 4 px on the card |
| 14 | A traffic light as a state machine | yes | no | Unreadably wide (text 6 px); two states read the same, their detail not drawn |
| 15 | An OAuth sign-in as a sequence | yes | yes | Complete and correct, but too wide: text 8 px on the card |
| 16 | Binary search as a flowchart | yes | yes | Good and correct |
| 17 | A bar chart | yes | yes | Good, correct values |
| 18 | Sine and cosine plotted | yes | yes | Good |

## Findings

1. **Labels are solved by the engine placing them.** No picture had a label over a shape or another label. The
   model never writes where a label goes.
2. **Both failures were one JSON slip**, caused by one ambiguous line in the help: a turn written inside a shape's
   list of numbers. Neither spec drew. → fixed: a repair pass for common slips.
3. **Illustrations look like their subject.** Filled organic parts, materials and shading gave the neuron, volcano,
   heart, water cycle and Earth a likeness the baseline's didn't have.
4. **Diagrams could come out too wide to read.** The URL shortener and the traffic light named a direction, and
   were laid out that way whatever the width; the sign-in's long messages made it too wide as well. → fixed: a
   direction is a wish the engine may turn down; a sequence diagram's messages wrap.
5. **Panels stacked.** The four-stroke engine's four panels were drawn one under another. → fixed: panels in a grid.
6. **A state's detail was left out without a word** (the traffic light). → fixed: a state's details are drawn.
7. **A flow too short to show its arrow** (the bridge). → fixed: short flows are drawn.
8. **No maps.** The Silk Road is a route with no land or coastlines. A known gap.
9. **Generic where the subject is abstract.** The transformer network is a clean box diagram and no more.

## What the revise step was worth

One look-and-revise call a picture brought all 18 to readable, and about doubled the cost. It mattered in five
cases: two errors (the plant cell and the water molecule, which hadn't drawn) and three diagrams too wide for their
card (the URL shortener, the traffic light, the sign-in). The engine had flagged all five itself, before any second
call. Elsewhere it fixed a small blemish in four pictures (volcano, water cycle, Earth, bridge) and otherwise changed
little, traded content for tidiness, or said "OK" (both charts). So the app retries once, only when the engine flags
a must-fix problem (`needsRevision`), and counts that retry in the send estimate (D161's rule 4, FE4): 5 calls here
in place of 18.

## Fixes made from the findings

Made on the branch after the run:

- a repair pass for common JSON slips, on the text, before parsing;
- a diagram's direction taken as a wish, not an order;
- panels laid out in a grid;
- details shown in a state diagram's states;
- short flows drawn clearly;
- captions for groups;
- messages wrapped in a sequence diagram.

With these, every first-shot spec of the run draws, and none is flagged as needing revision.

## Drawing speed

The engine's bench on the branch (medians; one machine's times):

| | A picture |
|---|---|
| Diagrams | 0.05–0.35 ms |
| Charts | 0.02–0.04 ms (a function plot 0.22 ms) |
| Illustrations | 0.8–4.6 ms |

The package has 127 tests.

## Known gaps

- Maps.
- Labels in a busy picture with several panels.
- Dead space in a tall top-down diagram.
- A small diagram isn't enlarged to its card.
- No animation, steps or 3D yet (FE2, FE3).

## What the track is measured against

FE7 makes the 18 prompts a script and runs it once, after FE5 and FE6 (about $0.80 a first-shot run, before retries
and the judge's calls). A model is shown each picture, unlabelled and in random order, beside the baseline's (for the
12 subjects it has) and this run's, with a written rubric: likeness to the subject, labels readable and attached,
nothing overlapping or cut off, use of the card, depth and polish. It also answers yes or no for each picture: good
enough to show. The project's owner looks at the 18 as well. It is done when:

- at least 15 of 18 pictures are good enough to show first shot;
- no picture has overlapping labels;
- the mean cost of a picture over the 12 baseline subjects is within 10% of the baseline's $0.047, retries included;
- render times are within the numbers above.
