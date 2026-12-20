# The figure spec, version 1

A spec is one JSON object that says what is in a figure. The engine decides where everything goes and how it looks.
This page is the format: what is fixed in version 1, and what may still be added. [`HELP.md`](HELP.md) is the same
format as a model is told to write it, in under 7,000 characters. The machine-readable form is
[`schema/figure.v1.schema.json`](schema/figure.v1.schema.json) (JSON Schema, draft 2020-12), published at
`https://raw.githubusercontent.com/mixedbits/figurefactory/main/schema/figure.v1.schema.json`.

## The version

- A spec may say `"version": 1`. A spec that says nothing is version 1; a model need not be told to write it.
- A version is a whole number. It is checked before anything else of the spec, its `type` included.
- A spec that names a later version is refused whole, with one message that names the versions the build reads.
- Anything that is not a whole number from 1 (`1.5`, `0`, a list, an object, `null`, text that is not a number) is
  refused as not a version. The number written as text (`"1"`, `"v1"`) is read, with a warning.

## The compatibility rule

Within version 1 the format only grows:

- a new `type`;
- a new **optional** key on an object;
- a new name in a closed list (a material, a kind, a view);
- a new form of a value where one form is already read (a list where a single value was);
- a limit or a bound that is raised.

A spec that is valid stays valid and keeps its meaning. What it draws changes only by polish: the same things,
in the same relation to each other, with the same labels; never something added, removed, renamed or moved to
mean something else.

Anything else is version 2: removing or renaming a key or a name, changing what a value means, its unit or its
default, making an optional key required, lowering a limit, changing a reference form. A version 1 reader refuses
a version 2 spec and says so.

**What an earlier build does with a spec written for a later build of version 1.** It still reads it, and says what
it could not use:

| The later spec has | The earlier build |
|---|---|
| a key it does not know | draws the figure without it, with a warning |
| a name it does not know in a closed list | draws with the default for that list, with a warning |
| a new form of a value | leaves out the part, the solid or the mark that has it, with a must-fix |
| a new `type` | refuses the spec: it has no reader for it |

So additions are safe to read, and are not all invisible: a host that wants every new thing drawn keeps its engine
current.

**A copy of the schema is a snapshot.** The schema grows with the format. A host must not use an old copy to turn
a spec down: a spec that an old copy calls invalid may be valid version 1 for the engine that draws it. Validate with
the schema of the engine in use, or let the engine read the spec and act on what it says.

## What is in the contract, and what is not

**In the contract**, and guaranteed for as long as version 1 is read:

- the keys and names in the tables below, with their meanings;
- the six spellings from before the format was fixed, in the column of old spellings: each is read as the key it
  names, with one warning.

**Not in the contract.** These are a convenience and are not part of the format. A model should not be told to
write them, and a later build of version 1 may give one of them a meaning of its own or stop reading it:

- the other spellings of keys and the other words for names, in the tables' columns of other spellings (`name` for
  `label`, `source` for `from`, `stone` for `rock`, a product's name for a node's kind);
- other forms the reader takes: `steps` read as a diagram's nodes or a sequence's messages when it has no list of
  its own; a node or a participant written as a bare string; a group that lists its `nodes`; a chart written as
  `"type": "chart"` with its kind under `chart` and its numbers under `data`; a point of a series as `{x, y}`;
  numbers written as text in a chart or a step; `"views"` written as `3`, `"3"`, `true` or `"all"`;
  `"cut": true` on a sphere; a `box` or a `sphere` with its one size in a list;
- three keys of style, which the reader still reads without comment and the schema does not have: `shade`,
  `texture` on a part, and `width` on a flow. The material says how a part is shaded; no spec is told to override it.
  `normalise` keeps them where a spec has them, so that the strict form draws the same picture; they are the one
  thing a strict form may hold that the schema does not describe.

## What is frozen

1. **Type names**: the fourteen values of `type` in the tables below. An illustration's type is `illustration`:
   every spec is a figure, and the fenced block a reply holds one in is `figure`, so no type has that name.
2. **Key names**: every key of every object in the tables below.
3. **Value shapes**: what each key holds, as the schema has it.
4. **Closed-list members**: every name in the tables below.
5. **Ids**: letters, digits, `_` and `-`, 1 to 40 of them. So an id can never be taken for a reference with a dot,
   an arrow or a star in it. A spec whose ids are anything else is still read, by its ids as they are, with one
   warning; in its strict form each such id is respelt as an id, the same wherever it is used.
6. **Reference forms** (how one thing names another):
   - an id is the text of an `id` key; ids are compared exactly;
   - an edge in a step: `"from>to"`, the two ids either side of `>`;
   - a message in a step: its `id`, or its number, which counts the calls only from 1 (a note has no number);
     a series: its `label`;
   - the start and the end of a state diagram: `"*"` as an edge's `from` or `to`;
   - an end of an illustration's `link`: `"id"` (the part's middle), `"id.left"`, `"id.right"`, `"id.top"`,
     `"id.bottom"` (the middle of that side of its box), or a point `[x, y]`;
   - a place on a solid: `"id"` (its middle), `"id.+-+"` (a corner of its own box by the sign of x, y and z, with
     `0` for the middle of that side), `"id.top"`, `"id.bottom"`, or a point `[x, y, z]`.
7. **The canvas of an illustration**: x runs from 0 to 100 left to right, y runs **down** from 0. Sizes and widths
   are in the same units. Coordinates from -50 to 150 are read; the picture is fitted to what its parts cover.
   Later parts cover earlier ones.
8. **The axes of a 3D figure**: x comes toward the viewer, y runs to the right, z is up. The front view looks along
   x. A box is `[w, d, h]`: w along x, d along y, h along z. Units are the spec's own: only proportions matter.
9. **Angles**: degrees, anticlockwise, everywhere: an ellipse's `turn`, a `sector`'s two angles (0 is to the right,
   90 is up), a tree's `angle` (the way its trunk points; 90 is up), a solid's `turn` (about the vertical, seen from
   above), a step's `turn` (a part about its own middle, a solid about its own upright). A view given as
   `[round, up]` is degrees round the vertical from the x axis and degrees above the ground.
10. **Steps**: a step's `move` is an offset from where the thing was **drawn**, not from where the step before left
    it; `turn` is degrees from how it was drawn; `grow` is a factor of the size it was drawn at.
11. **Defaults**: what a key means when it is left out.

    | Key left out | Read as |
    |---|---|
    | `version` | 1 |
    | a node's `label` | its `id` |
    | an edge's or a message's `kind` | `sync` |
    | `arrows` | `end` |
    | `direction` | the engine chooses |
    | a node's, a group's or a series' `color` | the engine chooses, by its kind or its place |
    | a part's `material` | `grey` |
    | a solid's or a layer's `material` | `sky` |
    | a flow's or a vector's `color` | `dark` |
    | `labels` | `both` |
    | an ellipse's fourth number | the third: a circle |
    | `turn` | 0 |
    | a `capsule`'s or a `link`'s `width` | 4 |
    | a `tube`'s `width` | 3 |
    | a tree's `angle`, `length`, `depth`, `spread`, `seed` | 90, 20, 3, 32, 1 |
    | a repeat's `count`, `seed` | 6, 1 |
    | a repeat's `follow` | true along a path, false in a part |
    | a `box` given as one number | a cube |
    | `axis` | `z` |
    | a vector's `from`, `length` | the origin, 1 |
    | `view` | `iso`, which the engine may turn to show the scene better |
    | a plot's `domain` | `[-10, 10]` |

12. **Text is text.** Nothing in a spec is markup, a style, a script or a link. All text is escaped where it is
    drawn. Ids never reach the picture. Characters that are not seen (control, format and tag characters, fillers)
    are taken out of text, but for the two joiners that letters need, U+200D and U+200C, which are kept where they
    stand between two characters.

## Keys and names that need a word

Most keys say what they are. These do not, or share a word with something else on purpose.

- **A sequence's messages.** A message with `from` and `to` is a call. Its `note` is a line of smaller text under
  its label. An entry with a `note` and no `from` or `to` is a note of its own, drawn over the participants in
  `over`. A message may carry an `id` for a step to name it by.
- **`color`** takes one list of names on a node, a group, a flow, a vector and a series, and every one of them is
  also a `material`. A name is the same colour wherever it is used. On a node, a group or a series, `dark` and
  `white` are drawn as `grey`: a card is never black or white.
- **`labels`** (an illustration): which side of the picture its labels stand on: `both`, `left` or `right`. Not to be
  confused with `axes.labels` (a 3D figure), the three names written at the ends of the axes.
- **`columns`** (an illustration with panels): how many panels across, 1 to 4. Left out, the engine chooses.
- **`anchor`** (a part): the point `[x, y]` on the part where its label's leader ends. Left out, the engine picks a
  spot that can be seen.
- **`seed`** (a tree; a repeat `in` a part): a whole number that picks one of the shapes or scatters the engine can
  make. The same seed gives the same picture.
- **`follow`** (a repeat): whether each copy turns to follow the path, or to a turn of its own in a part. It is not
  `turn`, which is an angle.
- **`cut`**: on a part of an illustration, `true` draws it as a sectioned face. On a sphere, it names how the sphere
  is cut open: `octant`, `quarter` or `half`.
- **`direction`** (a diagram): which way it is laid out, `right` or `down`. **`dir`** (a vector): which way the
  vector points, as `[x, y, z]` or a name.
- **`in`**: on a part, the id of the part it is clipped inside; in a repeat, the part its copies are scattered in;
  on a solid, the solid it stands in the middle of.
- **`measure`** (a dimension `of` a solid): on a solid with flat faces, `w`, `d` and `h` are its width, depth and
  height, as in a box's `[w, d, h]`. On a round solid, `r` is its radius, `d` its diameter and `h` its height. A
  letter that means nothing on the solid (`r` on a box, `w` on a cylinder) is ignored, with a warning.
- **`view`** (a 3D figure, or a step of one): where it is seen from.

  | View | Degrees round, degrees up | What it is |
  |---|---|---|
  | `iso` | 28, 22 | the usual three-quarter view; the engine may turn it to show the scene better |
  | `front` | 0, 0 | along x, straight on |
  | `side` | 90, 0 | along y, straight on |
  | `top` | 0, 90 | straight down |
  | `above` | 28, 48 | the usual view from higher up |
  | `low` | 28, 8 | the usual view from near the ground |

  A view the format does not have gives `iso`, with a warning.
- **`views`**: `"three"` lays the figure out as front, top and side views with the picture beside them.

## The two forms: lenient and strict

The reader is lenient. It mends three common slips in the JSON (prose or a fence round it, a comma before a closing
bracket, a `"key": value` pair inside an array), reads the spellings and forms listed above as not in the contract,
ignores a key it does not know and leaves out an entry it cannot read; each of the last three is a warning, and the
figure is drawn from what is left.

The schema is strict: it describes only the format's own keys and names. `normalise(spec)` gives the strict form of
what the reader read. There is one reader: as it reads a spec to draw it, it writes down each value it accepts under
the format's own key, and the strict form is what it has written down. So the strict form draws exactly the picture
the spec does, and reading it again changes nothing.

What the schema cannot say is left to the reader: that an id names something, that there is something to draw,
that a ring's inner radius is the smaller, that a sector's hole is inside it, that a layer is inside its sphere,
that an illustration's part is moved no further than its canvas.

## Messages

A reader answers with a picture and three lists, or with no picture and the first of these:

- **errors**: the spec is refused (not JSON, no known type, a later version, over a limit, nothing to draw);
- **warnings**: something in the spec was ignored, left out, replaced, respelt or mended;
- **must-fix**: the picture is wrong to show as it is: something asked for is missing, cut or hidden, or the text
  is too small to read;
- **advice**: it could be better.

A warning never calls for another round with the writer, and neither does advice: only a refusal or a must-fix
does. A door that gives a model its notes gives the must-fix ones first.

A label left out for want of room is advice, not a must-fix, where the figure says the same elsewhere: a solid's
label beside the small picture of a three-view or a net layout, which its title carries.

Each message is `where: what`. The wording is not part of the format; where a message is about, and which list it is
in, is what the conformance suite checks ([`CONFORMANCE.md`](CONFORMANCE.md)).

**Messages are text.** A message quotes the spec: a key, an id, a label. What it quotes is cut short and is never
markup, but it is the writer's own text all the same. A host shows messages as text, never as HTML, and never puts
one into anything that interprets it.

## Tables

<!-- tables: written by scripts/spec.ts, do not edit -->

### Objects and their keys

| Object | Keys | Other spellings read | Old spellings read, with a warning |
|---|---|---|---|
| A diagram (`architecture`, `state`, `flow`) | `version`, `type`, `title`, `subtitle`, `caption`, `nodes`, `edges`, `groups`, `direction`, `steps`, `animate` | `states` → `nodes`, `transitions` → `edges`, `links` → `edges` |  |
| A node (`nodes[]`) | `id`, `label`, `note`, `kind`, `group`, `color` | `name` → `label`, `description` → `note`, `subtitle` → `note`, `type` → `kind`, `colour` → `color` | `detail` → `note`, `tone` → `color` |
| A group (`groups[]`) | `id`, `label`, `parent`, `color` | `name` → `label`, `colour` → `color`; another form under `nodes` | `tone` → `color` |
| An edge (`edges[]`) | `id`, `from`, `to`, `label`, `kind`, `arrows` | `source` → `from`, `target` → `to`, `text` → `label`, `on` → `label`, `type` → `kind` | `style` → `kind` |
| A `sequence` | `version`, `type`, `title`, `subtitle`, `caption`, `participants`, `messages`, `steps`, `animate` | `actors` → `participants` |  |
| A participant (`participants[]`) | `id`, `label`, `kind` | `name` → `label`, `type` → `kind` |  |
| A message (`messages[]`): a call (`from`, `to`) or a note (`note`, `over`) | `id`, `from`, `to`, `label`, `kind`, `note`, `over` | `source` → `from`, `target` → `to`, `text` → `label`, `type` → `kind`, `style` → `kind` |  |
| A chart (`bar`, `line`, `area`, `scatter`, `pie`, `donut`, `histogram`, `plot`) | `version`, `type`, `title`, `subtitle`, `caption`, `source`, `xLabel`, `yLabel`, `unit`, `x`, `series`, `stacked`, `trend`, `slices`, `values`, `bins`, `functions`, `domain`, `range`, `steps`, `animate` | `categories` → `x`, `xlabel` → `xLabel`, `x_label` → `xLabel`, `ylabel` → `yLabel`, `y_label` → `yLabel`; another form under `chart`, `data` |  |
| A series (`series[]`) | `label`, `values`, `points`, `color` | `colour` → `color`; another form under `data` | `name` → `label` |
| A slice (`slices[]`) | `label`, `value` | `name` → `label` |  |
| A function (`functions[]`) | `label`, `expr` | `name` → `label` |  |
| An illustration (`figure`) | `version`, `type`, `title`, `subtitle`, `caption`, `labels`, `columns`, `parts`, `flows`, `panels`, `steps`, `animate` |  |  |
| A panel (`panels[]`) | `title`, `note`, `parts`, `flows` |  |  |
| A part (`parts[]`), besides its one shape and the keys that go with it | `id`, `material`, `label`, `note`, `in`, `fuse`, `cut`, `repeat`, `anchor` | style, not part of the format: `shade`, `texture` |  |
| A flow (`flows[]`) | `id`, `path`, `color`, `label`, `note` | `colour` → `color`, `points` → `path`; style, not part of the format: `width` |  |
| A repeat (`repeat`): `along` a path or `in` a part | `along`, `in`, `count`, `follow`, `seed` |  | `inside` → `in`, `turn` → `follow` |
| A 3D figure (`solid`) | `version`, `type`, `title`, `subtitle`, `caption`, `solids`, `axes`, `vectors`, `lines`, `points`, `angles`, `dims`, `view`, `views`, `net`, `hidden`, `steps`, `animate` |  |  |
| A solid (`solids[]`), besides its one shape | `id`, `material`, `at`, `on`, `beside`, `in`, `axis`, `turn`, `label`, `note`, `ghost`, `from`, `to`, `cut`, `layers`, `height` |  |  |
| A layer of a sphere (`layers[]`) | `r`, `material`, `label`, `note` |  |  |
| Axes (`axes`, when it is an object) | `length`, `labels`, `at` |  |  |
| A vector (`vectors[]`) | `id`, `from`, `to`, `dir`, `length`, `label`, `color` | `colour` → `color` |  |
| A line (`lines[]`) | `id`, `from`, `to`, `label`, `dashed` |  |  |
| A point (`points[]`) | `id`, `at`, `label` |  |  |
| An angle (`angles[]`) | `id`, `at`, `from`, `to`, `label` |  |  |
| A dimension (`dims[]`): a measure `of` a solid, or the distance `from` one place `to` another | `id`, `of`, `measure`, `from`, `to`, `label` |  |  |
| A step (`steps[]`) | `caption`, `show`, `hide`, `focus`, `run`, `move`, `turn`, `grow`, `set`, `view` | `text` → `caption`, `title` → `caption`, `highlight` → `focus` |  |

### Shapes

| Shape of a part | Keys that go with it | Not allowed on it |
|---|---|---|
| `blob` |  |  |
| `poly` |  |  |
| `path` |  |  |
| `ellipse` | `turn` (old spelling: `rot` → `turn`) |  |
| `rect` | `r` |  |
| `capsule` | `width` |  |
| `ring` |  |  |
| `sector` | `inner` |  |
| `band` |  |  |
| `tube` | `width` | `repeat` |
| `tree` | `angle`, `length`, `depth`, `spread`, `width`, `seed` | `repeat` |
| `link` | `width`, `coils` | `repeat`, `in`, `fuse` |

Other words read as a part's shape: `circle` → `ellipse`, `polygon` → `poly`.

| Shape of a solid | Keys that go with it |
|---|---|
| `box` |  |
| `sphere` | `cut`, `layers` |
| `hemisphere` |  |
| `cylinder` | `from`, `to` |
| `cone` | `from`, `to` |
| `frustum` |  |
| `prism` |  |
| `pyramid` |  |
| `wedge` |  |
| `plane` |  |
| `extrude` | `height` |
| `revolve` |  |

Other words read as a solid's shape: `cuboid` → `box`, `cube` → `box`, `ball` → `sphere`, `dome` → `hemisphere`, `ramp` → `wedge`, `quad` → `plane`, `lathe` → `revolve`.

### Closed lists

| List | Names | Other words read as one of them |
|---|---|---|
| `type` | `architecture`, `state`, `flow`, `sequence`, `bar`, `line`, `area`, `scatter`, `pie`, `donut`, `histogram`, `plot`, `illustration`, `solid` | `system` → `architecture`, `systemdesign` → `architecture`, `statemachine` → `state`, `flowchart` → `flow`, `process` → `flow`, `function` → `plot`, `functions` → `plot`, `doughnut` → `donut`, `column` → `bar`, `figure` → `illustration`, `drawing` → `illustration`, `picture` → `illustration`, `3d` → `solid`, `solids` → `solid`, `scene3d` → `solid` |
| `kind` of an architecture node or a participant | `user`, `client`, `mobile`, `cdn`, `loadbalancer`, `gateway`, `service`, `api`, `function`, `worker`, `queue`, `cache`, `database`, `storage`, `search`, `auth`, `external`, `monitor`, `mail`, `scheduler`, `model`, `file` | `server` → `service`, `microservice` → `service`, `backend` → `service`, `app` → `service`, `db` → `database`, `sql` → `database`, `postgres` → `database`, `postgresql` → `database`, `mysql` → `database`, `mongodb` → `database`, `datastore` → `database`, `replica` → `database`, `redis` → `cache`, `memcached` → `cache`, `kafka` → `queue`, `topic` → `queue`, `stream` → `queue`, `bus` → `queue`, `broker` → `queue`, `pubsub` → `queue`, `sqs` → `queue`, `rabbitmq` → `queue`, `browser` → `client`, `web` → `client`, `frontend` → `client`, `webapp` → `client`, `spa` → `client`, `person` → `user`, `actor` → `user`, `customer` → `user`, `phone` → `mobile`, `ios` → `mobile`, `android` → `mobile`, `thirdparty` → `external`, `saas` → `external`, `internet` → `external`, `stripe` → `external`, `apigateway` → `gateway`, `proxy` → `gateway`, `router` → `gateway`, `ingress` → `gateway`, `lb` → `loadbalancer`, `balancer` → `loadbalancer`, `bucket` → `storage`, `s3` → `storage`, `blob` → `storage`, `objectstorage` → `storage`, `objectstore` → `storage`, `disk` → `storage`, `lambda` → `function`, `serverless` → `function`, `edge` → `cdn`, `job` → `worker`, `consumer` → `worker`, `processor` → `worker`, `identity` → `auth`, `idp` → `auth`, `login` → `auth`, `oauth` → `auth`, `index` → `search`, `elasticsearch` → `search`, `metrics` → `monitor`, `logs` → `monitor`, `monitoring` → `monitor`, `observability` → `monitor`, `email` → `mail`, `smtp` → `mail`, `notification` → `mail`, `notifications` → `mail`, `document` → `file`, `cron` → `scheduler`, `timer` → `scheduler`, `ml` → `model`, `ai` → `model`, `llm` → `model` |
| `kind` of a flow node | `start`, `end`, `decision`, `io`, `step` | `terminal` → `end`, `stop` → `end`, `condition` → `decision`, `if` → `decision`, `input` → `io`, `output` → `io`, `data` → `io`, `process` → `step`, `action` → `step` |
| `kind` of a state node | `state`, `initial`, `final` | `start` → `initial`, `end` → `final` |
| `kind` of an edge | `sync`, `async`, `data` | `dashed` → `async`, `event` → `async`, `asynchronous` → `async`, `dotted` → `data` |
| `kind` of a message | `sync`, `reply`, `async` | `return` → `reply`, `response` → `reply`, `dashed` → `reply`, `event` → `async` |
| `arrows` of an edge | `end`, `both`, `none` |  |
| `direction` of a diagram | `right`, `down` | `lr` → `right`, `horizontal` → `right`, `leftright` → `right`, `tb` → `down`, `td` → `down`, `vertical` → `down`, `topbottom` → `down` |
| `color` of a node, a group, a flow, a vector, a series | `red`, `orange`, `yellow`, `green`, `teal`, `cyan`, `blue`, `indigo`, `purple`, `pink`, `grey`, `dark`, `white` | `rose` → `pink`, `amber` → `yellow`, `gold` → `yellow`, `violet` → `purple`, `slate` → `grey`, `gray` → `grey`, `black` → `dark` |
| `material` of a part, a solid, a layer; a step's `set` | `rock`, `bedrock`, `soil`, `humus`, `sand`, `clay`, `magma`, `lava`, `fire`, `water`, `ice`, `air`, `cloud`, `ash`, `metal`, `steel`, `glass`, `wood`, `leaf`, `stem`, `tissue`, `muscle`, `bone`, `fat`, `membrane`, `fluid`, `vapour`, `red`, `orange`, `yellow`, `green`, `lime`, `teal`, `cyan`, `blue`, `sky`, `indigo`, `purple`, `pink`, `brown`, `grey`, `white`, `dark` | `stone` → `rock`, `granite` → `bedrock`, `concrete` → `bedrock`, `dirt` → `soil`, `earth` → `soil`, `mud` → `clay`, `snow` → `ice`, `smoke` → `ash`, `iron` → `steel`, `copper` → `metal`, `plant` → `leaf`, `grass` → `leaf`, `bark` → `wood`, `skin` → `tissue`, `flesh` → `tissue`, `blood` → `red`, `liquid` → `fluid`, `oil` → `fluid`, `gas` → `vapour`, `steam` → `vapour`, `vapor` → `vapour`, `gray` → `grey`, `black` → `dark`, `violet` → `purple`, `gold` → `yellow`, `amber` → `yellow`, `rose` → `pink`, `slate` → `grey` |
| `labels` of an illustration | `both`, `left`, `right` |  |
| side of a part a link ends on (`"id.left"`) | `left`, `right`, `top`, `bottom` |  |
| `view` of a 3D figure or of a step | `iso`, `front`, `side`, `top`, `above`, `low` | `isometric` → `iso`, `3d` → `iso`, `default` → `iso`, `plan` → `top`, `elevation` → `front` |
| `cut` of a sphere | `octant`, `quarter`, `half` |  |
| `axis` of a solid | `x`, `y`, `z` |  |
| `measure` of a dimension | `r`, `d`, `h`, `w` | `radius` → `r`, `diameter` → `d`, `depth` → `d`, `l` → `d`, `length` → `d`, `height` → `h`, `width` → `w` |
| `dir` of a vector, when not `[x, y, z]` | `up`, `down`, `x`, `y`, `z`, `-x`, `-y`, `-z`, `normal`, `-normal`, `uphill`, `downhill` | `-up` → `down`, `-down` → `up`, `-uphill` → `downhill`, `-downhill` → `uphill` |
| place on a solid (`"id.top"`), besides three signs | `top`, `bottom` | `apex` → `top`, `base` → `bottom`, `centre` → `000`, `center` → `000` |

### Limits

| Limit | Value |
|---|---|
| `input` | 200000 |
| `title` | 120 |
| `label` | 80 |
| `note` | 140 |
| `caption` | 320 |
| `nodes` | 60 |
| `edges` | 120 |
| `groups` | 16 |
| `groupDepth` | 4 |
| `participants` | 12 |
| `messages` | 60 |
| `series` | 6 |
| `points` | 400 |
| `categories` | 40 |
| `slices` | 12 |
| `histogramValues` | 5000 |
| `functions` | 4 |
| `expression` | 120 |
| `parts` | 80 |
| `flows` | 16 |
| `panels` | 6 |
| `outlinePoints` | 64 |
| `pathChars` | 1500 |
| `pathSegments` | 120 |
| `repeatCount` | 60 |
| `repeatTotal` | 300 |
| `treeDepth` | 5 |
| `clipDepth` | 4 |
| `coordMin` | -50 |
| `coordMax` | 150 |
| `steps` | 20 |
| `stepRefs` | 40 |
| `movePoints` | 8 |
| `solids` | 40 |
| `shells` | 8 |
| `marks` | 24 |
| `profilePoints` | 32 |
| `solidMax` | 10000 |
| `solidMin` | 0.001 |
| `errors` | 20 |
| `warnings` | 40 |
| `notes` | 30 |

### Bounds of numbers

| Number | Least | Most |
|---|---|---|
| `partTurn` | -360 | 360 |
| `rectRadius` | 0 | 50 |
| `rodWidth` | 0.2 | 60 |
| `tubeWidth` | 0.2 | 40 |
| `sectorAngle` | -720 | 720 |
| `treeAngle` | -720 | 720 |
| `treeLength` | 1 | 120 |
| `treeSpread` | 0 | 90 |
| `treeWidth` | 0.2 | 30 |
| `seed` | 0 | 1000000 |
| `coils` | 2 | 24 |
| `columns` | 1 | 4 |
| `flowWidth` | 0.5 | 8 |
| `sides` | 3 | 12 |
| `bins` | 2 | 40 |
| `stepTurn` | -1080 | 1080 |
| `stepGrow` | 0.05 | 8 |
| `viewRound` | -3600 | 3600 |
| `viewUp` | -90 | 90 |

<!-- end of tables -->
