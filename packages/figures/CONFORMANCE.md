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
| `case/…` | 67 | the version field, specs that are refused, JSON that is mended, other and old spellings, ids that are not ids, unknown keys and names, entries that are left out, numbers out of bounds, markup in text |

## A case

```json
{
  "id": "case/part-left-out",
  "about": "A part whose shape cannot be read is left out, and that has to be fixed.",
  "case": "part-left-out",
  "expect": {
    "must": {
      "outcome": "drawn",
      "validAsWritten": false,
      "repairs": 0,
      "mustFix": [
        "parts[1]",
        "parts[2]"
      ],
      "strictFormDrawsTheSame": true,
      "probes": {
        "read": {
          "parts.rect": 1
        },
        "labels": [
          1,
          1
        ],
        "dashed": 0,
        "arrowheads": [
          0,
          0
        ],
        "where": {
          "Kept": [
            0.09,
            0.12
          ]
        }
      },
      "normalised": {
        "version": 1,
        "type": "illustration",
        "parts": [
          {
            "rect": [
              10,
              10,
              80,
              60
            ],
            "material": "rock",
            "label": "Kept"
          }
        ]
      }
    },
    "engine": {
      "warnings": [
        "parts[1]",
        "parts[1].ellipse",
        "parts[2]"
      ],
      "advice": [],
      "size": [
        680,
        433
      ],
      "texts": 1,
      "elements": 26,
      "normalise": "changed"
    }
  }
}
```

The input is the text of `file` (a path from the package), or the entry of `cases.json` with the id in `case`: its
`text` as it stands, or its `spec` as a parsed value. Every case is drawn for a width of `suite.width` px (680).

What is expected comes in two parts.

### `must`: what any implementation must match

| Expectation | Meaning | Compared |
|---|---|---|
| `outcome` | `drawn`: a picture came back. `refused`: errors and no picture. | exactly |
| `validAsWritten` | Whether the input, parsed as JSON with nothing mended or respelt, is valid against the schema. `null` when it is not JSON. | exactly |
| `repairs` | How many slips in the JSON were mended before it was read. | exactly |
| `errors`, `mustFix` | Where each message of that list is about: the text before its first `": "`, sorted. The wording after it is not compared. | exactly, as lists |
| `strictFormDrawsTheSame` | The strict form of the spec, drawn, is the picture the spec gives. Always `true`: a case fails when it is not. | must be true |
| `probes` | What the picture means, counted: below. | below |
| `normalised` | For the cases written for the suite: the strict form, compared as JSON whatever the order of keys. | exactly |

The probes are what catches a change of meaning that leaves the outcome alone:

| Probe | Meaning | Compared |
|---|---|---|
| `read` | How many things of each kind the reader read, counted in the strict form: `nodes.decision`, `edges.async`, `messages.reply`, `messages.note`, `parts.ellipse`, `solids.box`, `dims.h`. `usual` is an entry with no kind of its own. | exactly |
| `labels` | How many of the spec's labels are in the picture whole, and how many the spec has. A label wrapped over lines counts; one cut short does not. | exactly |
| `dashed` | How many lines of the picture are dashed or dotted: an async edge, a reply, a hidden edge. | exactly |
| `arrowheads` | How many arrowheads the picture has: filled ones, and open ones. | exactly |
| `where` | For up to four labels, where in the picture each is written: across and down, as shares of its width and height. | within `tolerance.whereShare` each way |

### `engine`: what only this engine is held to

| Expectation | Meaning | Compared |
|---|---|---|
| `warnings`, `advice` | Where each message of that list is about. | exactly, as lists |
| `size` | Width and height of the picture in px. | within `tolerance.sizePx` px or `tolerance.sizeShare` of the value, whichever is more |
| `texts` | How many pieces of text the picture has. | exactly |
| `elements` | How many elements the picture has. | within `tolerance.elementsShare` of the value |
| `normalise` | Whether the strict form differs from the spec as written by more than the added `version`. | exactly |

The pictures themselves are not compared: two implementations need not write the same SVG.

## What holds of every spec

The package's own tests check these on every case, and on every spec of the suite made wrong a dozen ways (a key
spelt twice, a number out of range, a key gone, a value of another type):

1. A spec that is drawn has a strict form. The strict form is valid against the schema, but for the three keys of
   style it keeps ([`SPEC.md`](SPEC.md)).
2. The strict form draws the same picture as the spec it came from. The runner checks this of every case too.
3. The strict form is its own strict form.
4. A spec the strict form leaves exactly as it was written is valid as written.

## Running it

```
node conformance/run.ts                    this package's engine against suite.json, everything compared
node conformance/run.ts --must-only        only what any implementation must match
node conformance/run.ts --engine ./x.ts    another build: a module that exports renderFigure, normalise, checkSpec
node conformance/run.ts --write            record what this engine does as the suite
```

It prints each case that differs with what was expected and what came back, and exits with 1 if any does.

For an implementation in another language: read `suite.json`, give each case's input to your reader, build the same
record from what it answers, and compare `must` by the tables above. `run.ts` is the reference for how each number
is counted; how an implementation finds the dashed lines and the arrowheads of its own pictures is its own business.

## Changing the suite

A change to `suite.json` is a change to what version 1 means, so it is read line by line in review. Within version 1
nothing under a case's `must` changes, but that a `where` may move by polish; no warning is added to a spec that is
valid as written. What is under `engine` may move by polish; new cases may be added.
