# The conformance suite

The suite says what a reader of version 1 of the format does with a set of specs. An implementation that gives the
expected result for every case reads the format the way this one does.

## What is in it

- [`conformance/suite.json`](conformance/suite.json): the cases, each with what is expected.
- [`conformance/cases.json`](conformance/cases.json): the specs written for the suite, each with a line on what it
  is there for. Most are wrong in one way.
- [`conformance/run.ts`](conformance/run.ts): a runner.
- The other specs are the files the cases name under [`examples/`](examples).

| Cases | Count | What they are |
|---|---|---|
| `example/…` | 36 | one or more of every type, written by hand, valid as written |
| `motion/…` | 10 | figures with steps |
| `live/…` | 34 | what a model wrote for 18 requests, first shot and after one look at its own picture; two are replies that were not valid JSON |
| `live3d/…` | 11 | what a model wrote for 10 requests for 3D figures |
| `case/…` | 46 | the version field, specs that are refused, JSON that is mended, other and old spellings, unknown keys and names, entries that are left out, markup in text |

## A case

```json
{
  "id": "case/part-left-out",
  "about": "A part whose shape cannot be read is left out, and that has to be fixed.",
  "case": "part-left-out",
  "expect": {
    "outcome": "drawn",
    "validAsWritten": false,
    "repairs": 0,
    "warnings": ["parts[1]", "parts[1].ellipse", "parts[2]"],
    "mustFix": ["parts[1]", "parts[2]"],
    "advice": [],
    "size": [680, 433],
    "texts": 1,
    "elements": 26,
    "normalise": "changed",
    "normalised": { "version": 1, "type": "figure", "parts": [{ "rect": [10, 10, 80, 60], "material": "rock", "label": "Kept" }] }
  }
}
```

The input is the text of `file` (a path from the package), or the entry of `cases.json` with the id in `case`: its
`text` as it stands, or its `spec` as a parsed value. Every case is drawn for a width of `suite.width` px (680).

| Expectation | Meaning | Compared |
|---|---|---|
| `outcome` | `drawn`: a picture came back. `refused`: errors and no picture. | exactly |
| `validAsWritten` | Whether the input, parsed as JSON with nothing mended or respelt, is valid against the schema. `null` when it is not JSON. | exactly |
| `repairs` | How many slips in the JSON were mended before it was read. | exactly |
| `warnings`, `mustFix`, `advice`, `errors` | Where each message of that list is about: the text before its first `": "`, sorted. The wording after it is not compared. | exactly, as lists |
| `size` | Width and height of the picture in px. | within `tolerance.sizePx` px or `tolerance.sizeShare` of the value, whichever is more |
| `texts` | How many pieces of text the picture has (`<text>` elements). | exactly |
| `elements` | How many elements the picture has. | within `tolerance.elementsShare` of the value |
| `normalise` | Whether the strict form of the spec differs from it by more than the added `version`. | exactly |
| `normalised` | For the cases written for the suite: the strict form, compared as JSON whatever the order of keys. | exactly |

The pictures themselves are not compared: two implementations need not write the same SVG.

## Three things every case must also satisfy

These hold for every input, and the package's own tests check them on every case:

1. A spec that is drawn has a strict form, and the strict form is valid against the schema.
2. The strict form draws the same picture as the spec it came from.
3. A spec is valid as written exactly when its strict form is the spec itself (with `version` added).

## Running it

```
node conformance/run.ts                    this package's engine against suite.json
node conformance/run.ts --engine ./x.ts    another build: a module that exports renderFigure, normalise, checkSpec
node conformance/run.ts --write            record what this engine does as the suite
```

It prints each case that differs with what was expected and what came back, and exits with 1 if any does.

For an implementation in another language: read `suite.json`, give each case's input to your reader, build the same
record from what it answers, and compare by the table above. `run.ts` is about 250 lines and is the reference for
how each number is counted.

## Changing the suite

A change to `suite.json` is a change to what version 1 means, so it is read line by line in review. Within version 1
a case's `outcome`, `validAsWritten`, `repairs`, `mustFix`, `errors` and `normalised` do not change, and no warning
is added to a spec that is valid as written. Sizes and counts may move by polish; new cases may be added.
