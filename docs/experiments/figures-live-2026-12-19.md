# Figures engine, first live test, 2026-12-19

The first live run of the figures engine ([`PLAN.md`](../../PLAN.md), rows FE1–FE9; [`DESIGN.md`](../DESIGN.md),
D161), against [the drawing baseline](drawing-baseline-2026-12-19.md) of the same day. The question: asked for the
same pictures in the same way, how good is what the tutor draws with the new engine, and what does it cost?

**How it was run.** The tutor was asked for 18 pictures, one a call, each request built the same
way as the baseline's; in place of the sketch help, the request carried the whole figures help (5,494 characters). The 18
are the baseline's 12 subjects and 6 prompts for diagrams and charts. The model replied with a JSON spec; the engine
on the branch `exp/figures-engine` drew it. The pictures were judged by eye. Then every picture got one
look-and-revise call: the model was shown its picture with the engine's notes and asked for a corrected spec. The
whole test cost $1.48. The run's 34 specs are kept as the package's regression tests
(FE1). No pictures and no replies are kept here.

## Cost

A first-shot picture, against the baseline's:

| | Figures engine | Baseline |
|---|---|---|
| Input tokens (a call) | about 4,748 | about 5,440 |
| Output tokens | about 1,796 | about 1,100 |
| Cost | about $0.051 | about $0.047 |
| Time | about 17 s | about 10 s |

The request is shorter and the reply longer: a JSON spec takes more words than a sketch. The time is the model's;
drawing takes a few milliseconds at most (below).

## The pictures

16 of 18 drew first shot. Of the baseline's 12 subjects, 10 drew first shot and 9 were good enough to show, against
the baseline's 3. No picture had overlapping labels; 10 of the baseline's 12 did.

| # | Asked for | Drew first shot | Noted |
|---|---|---|---|
| 1 | A neuron | yes | Good |
| 2 | An erupting volcano, cut through | yes | Good |
| 3 | A heart with its blood flow | yes | Very good |
| 4 | A plant cell | no | The spec didn't parse (the JSON slip below); good after the revise call |
| 5 | The water cycle | yes | Good |
| 6 | A four-stroke engine | yes | The right content, but its panels stacked too tall |
| 7 | The Earth's layers | yes | Good |
| 8 | A suspension bridge with its forces | yes | Recognisable; one arrow too short |
| 9 | A transformer network | yes | Clean but generic |
| 10 | A block on a ramp | yes | Correct |
| 11 | A water molecule's polarity | no | The spec didn't parse (the same slip); good after the revise call |
| 12 | The Silk Road's route | yes | Not a map |
| 13 | A URL shortener's architecture | yes | Unreadably wide first shot |
| 14 | A traffic light as a state machine | yes | Unreadably wide first shot |
| 15 | An OAuth sign-in as a sequence | yes | Correct, but its text small |
| 16 | Binary search as a flowchart | yes | Good |
| 17 | A bar chart | yes | Good |
| 18 | Sine and cosine plotted | yes | Good |

## Findings

1. **Labels are solved by the engine placing them.** No picture had a label over a shape, a line or another label.
   The model never writes where a label goes.
2. **Both failures were one JSON slip**, caused by one ambiguous line in the help. Neither spec drew.
   → fixed: a repair pass for common slips.
3. **Illustrations look like their subject.** Filled organic parts, materials and cut-aways gave the neuron, volcano,
   heart, water cycle and Earth a likeness the baseline's didn't have.
4. **Diagrams could come out too wide to read.** The URL shortener and the traffic light were laid out in the
   direction the spec named, whatever the width. → fixed: a direction is a wish the engine may turn down.
5. **Panels stacked.** The four-stroke engine's four panels were drawn one under another. → fixed: panels in a grid.
6. **Small text in a sequence diagram** with long messages (the sign-in). → fixed: messages wrap.
7. **No maps.** The Silk Road is a route with no land or coastlines. A known gap.
8. **Generic where the subject is abstract.** The transformer network is a clean box diagram and no more.

## What the revise step was worth

One look-and-revise call a picture brought all 18 to readable, and doubled the cost. It mattered in five cases, and
the engine had flagged all five itself: an error, or a picture too wide. So the app retries once, only when the engine flags a must-fix problem (`needsRevision`), and counts that
retry in the send estimate (D161's rule 4, FE4).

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

FE7 makes the 18 prompts a script and runs it once, after FE4 (about $0.80 a first-shot run, before the judge's
calls), judged blind against the baseline's pictures and this run. It is done when:

- at least 15 of 18 pictures are good enough to show first shot;
- no picture has overlapping labels;
- a first-shot picture costs within 10% of the baseline's $0.047;
- render times are within the numbers above.
