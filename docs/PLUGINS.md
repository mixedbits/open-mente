# Writing a plugin

A plugin makes OpenMente good at one kind of learning. A model can talk about chess; it can't be trusted to know which
moves are legal. A plugin brings the code that knows, and the figures to learn with, and the app asks it wherever a model
or a tutor is at work in a goal it is about.

[`plugins/chess`](../plugins/chess) is the example to read beside this: it uses nearly all of what is here. [`plugins/go`](../plugins/go) is a second, with an engine that is slower to start and problems it made itself. Why things are as
they are is in [`DESIGN.md` §13i](DESIGN.md). Only official plugins run in the app people download, so a plugin is added by a pull request here (or
in a fork, with keys of its own).

## What a plugin can do

| It can… | By | Chess does it to… |
|---|---|---|
| **Say how the subject is taught** | `guidance` | say why a move is good, not only that it is |
| **Work out facts** for a model, before it answers | `facts` | give the position, legal moves, threats and best line |
| **Check what a model wrote** | `checks` | send back a line with a move that can't be played |
| **Offer tools** a model may use as it answers | `tools` | (none yet) |
| **Draw figures** in lessons and replies | `kinds`, `frame.js` | play the moves of a lesson on a board |
| **Answer its figure** while the learner uses it | `asks`, `openmente.ask` | play against them |
| **Ask the learner something** in a figure, and react at once | `asking`, its own rows | "find the move": right or wrong, and why |
| **Set questions that count**, and grade them | `exercises`, `openmente.give` | puzzles in practice, checkpoints and a lesson's check |
| **Open from a goal's page** | `start` | **Play chess** |
| **Let the tutor see** what the learner is doing | `openmente.keep(state, words)` | advise on the game that is open |
| **Let the tutor point** at the learner's figure | `beside`, `openmente.tell` | draw arrows on their own board |
| **Know when the tutor helped** | `openmente.onTutor` | rate the learner on their own, and with help |
| **Keep things for good** | `openmente.record`, `records` | keep every game, with playback |

Each is optional. Start with `facts` or one figure.

**What it can't do**, whatever it asks: call a model or see an API key, change the learner's record or what counts as evidence (it says whether an answer to its own exercise is right, and the app what that counts for), or add pages
of its own. The app does those. A figure's page also has no network. A plugin's process is given no key and an empty environment. On a Mac it
reads only its own folder and the system's files, writes no file, has no network, and starts only the programs in its folder. On Linux the same runs under
Landlock and a seccomp filter (Linux 5.13 or later), so it can start only programs in its folder and its runtime. On Windows it runs in an AppContainer
that reads its folder and runtime but writes no file there and has no network; Windows may still let it start a system program, inside the same container,
and gives it the container's own storage. Where the system's confinement isn't there, no plugin runs. Every plugin is reviewed.

## A first plugin

Three files. It knows the notes of a scale, and shows one.

`plugin.json`

```json
{
  "manifest": {
    "contract": 2,
    "id": "scales",
    "title": "Scales",
    "subjects": ["music theory", "scales"],
    "about": "Shows a scale's notes, and gives the tutor the right ones.",
    "guidance": "Let the learner hear and name a scale before its rule.",
    "facts": true,
    "kinds": [
      {
        "name": "scale",
        "tasks": [],
        "help": "The notes of a major scale, in a row. One row: root \"D\"."
      }
    ]
  },
  "version": "0.1.0",
  "worker": "worker.mjs",
  "frame": "frame.js"
}
```

`worker.mjs`, the program the app asks: one request on its input, one reply on its output.

```js
import { readFileSync } from "node:fs";

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const major = (root) => [0, 2, 4, 5, 7, 9, 11, 12].map((step) => NOTES[(NOTES.indexOf(root) + step) % 12]);
const rootIn = (text) => /\broot\s*:?\s*"?([A-G]#?)/i.exec(text)?.[1].toUpperCase();

const request = JSON.parse(readFileSync(0, "utf8"));
const answers = {
  // What is true of what is being asked about, or null when it is about something else.
  facts: ({ text }) => {
    const root = /\b([A-G]#?) major\b/.exec(text)?.[1];
    return root ? { scale: `${root} major`, notes: major(root).join(" ") } : null;
  },
  // A figure's rows, read; null when they can't be.
  read: ({ text }) => (rootIn(text) ? { root: rootIn(text) } : null),
  // A picture of it that stands on its own, and the same in words.
  still: ({ description: { root } }) => ({
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 40"><text x="8" y="26">${major(root).join("  ")}</text></svg>`,
    words: `The ${root} major scale: ${major(root).join(", ")}.`,
  }),
};
console.log(JSON.stringify({ id: request.id, result: answers[request.method](request) }));
```

`frame.js`, what the figure runs on the page:

```js
openmente.onShow((root, { block }) => {
  const [, note] = /\broot\s*:?\s*"?([A-G]#?)/i.exec(block);
  root.textContent = `The major scale from ${note}`;
});
```

Run the app with it, from this repository's root. Its folder needs no signature then:

```sh
OPENMENTE_PLUGINS="/path/to/scales" pnpm dev
```

`plugin.json` is read as the app starts: start it again after a change there.

It is then in **Settings → Plugins**, and on in goals whose text holds one of its `subjects`. A model shows its figure by writing this block; `title`
is the app's to read, the other rows are the plugin's own:

````
```interactive
kind: scales.scale
title: D major
root "D"
```
````

## Where it takes part

The app says which place it is (`place`), not which page. The list for every single call to a model is `MODEL_PLACES` in
[`packages/gateway/src/plugins/places.ts`](../packages/gateway/src/plugins/places.ts), and is kept whole by the compiler: a new
kind of call doesn't build until it says what plugins may do there.

| Where a model is used | `place` | A plugin may give |
|---|---|---|
| Planning a roadmap, filling in a course | `plan` | guidance, tools, checks |
| Suggesting goals | `plan` | guidance |
| Writing a lesson, guided ones too | `lesson` | guidance, facts, tools, figures, checks |
| Practice, a lesson's check, checkpoints | `practice` | guidance, tools, figures, checks |
| A field's exam | `standing` | guidance, tools, figures, checks |
| Every tutor | `tutor` | guidance, facts, tools, figures, checks |
| A tutor's answer from sources, or its own drawing put right | `tutor` | less: see the list |
| Grading, a second opinion | `grade` | facts, tools, checks |
| Saying what went wrong in an answer | `grade` | guidance, facts, tools, checks |
| Judging whether help was given on graded work | `grade` | facts |
| Putting the learner's record in words | `standing` | guidance, facts |
| Reading handwriting or a photographed page | `read` | guidance only: what the learner wrote stays as they wrote it |
| Changing a document in research | `research` | guidance, facts, tools, checks |
| Finding sources | `research` | guidance, checks |

A figure is shown wherever a model's text is shown in blocks. With the plugin off or gone, its picture is; in print and in notes, its title, and that it is an interactive figure.

## What the worker is asked

Every request has an `id` and a `method`; the reply is `{ id, result }`, or `{ id, error }`. The types are in
[`packages/plugin-sdk`](../packages/plugin-sdk/src/index.ts).

| `method` | Given | Answers |
|---|---|---|
| `facts` | `place`, `subject` (the first of the plugin's own), `text`: the last 12,000 characters of what the model is asked | a small object, or `null` when it has nothing to say |
| `check` | `place`, `text`: what the model wrote, as its reader will see it (over 40,000 characters isn't checked) | `{ ok: true }`, or `{ ok: false, notes: ["Nf6 can't be played by White."] }`: up to 5, of 300 characters |
| `tool` | `name`, `args`: every one that was declared | whatever the model needs, in 2,400 characters. A model may ask three times in one answer |
| `read` | `kind`, `text`: a figure's block | a description of it, or `null` when it can't be read |
| `still` | `kind`, `description`: what `read` answered | `{ svg, words }`: the SVG with its `xmlns`, and words that aren't empty |
| `ask` | `kind`, `data`: what its figure asks | whatever the figure needs |
| `exercises` | `kind`, `task`, `topics` (those of its own the concept's title holds), `count`, `difficulty` (1 to 3), `avoid`: the blocks of those the learner had | a list, as below; fewer when there are no more |
| `grade` | `kind`, `task`, `description`: the exercise's `key`, `answer`: what the figure gave | `{ score, feedback }`: from 0 to 1, and words for the learner |

- **It is started for each request, and stopped after.** It keeps nothing in memory between two, and has **2 seconds** in all, its start among them (**6** for an ordinary `ask`, **120** for an explicit standalone `analyze` request). Past that the app goes on
  without it. Three failures in a row and it is left alone for five minutes.
- **A check sends a text back to be written again, once.** So a note that is itself wrong costs a right text: when the code isn't sure, say nothing. A tutor's reply is
  read as it comes and isn't written again: the notes stand under it, for the learner to read ("Checked by the Chess plugin: …").
- **What goes wrong is answered in `result`.** An `error` is a failure: the learner is told only that the plugin didn't answer. What it writes to its error output isn't kept.
- **Facts are read as data.** Say what is so, briefly, and what it is about: the text may hold more than one thing.
- **It may bring a program of its own** (chess's engine, Go's), for each system. A file of 50 MB or more isn't kept in this repository: the build gets it, and takes only the very one it knows by its hash (`plugins/go/scripts/fetch.ts`). `platforms` in `plugin.json` says which it runs on.

## What the figure's page can do

Its program (`frame`) is one script. It runs in a sealed frame, once `read` and `still` have answered for that figure, and meets the app only through `openmente`. Images and fonts can't be loaded there, not even
from `data:`: draw with SVG or a canvas. It is as high as what it draws, up to 1,600 pixels.

| | |
|---|---|
| `onShow(draw)` | `draw(root, { kind, block, dark, graded, started, answer, kept, latest })` draws into `root`. When it throws, the figure's picture stays |
| `give(text)` | In an exercise of the plugin's own: the learner's answer, in words they can read (`Nf3`). Again at each change, and `""` when it is taken back |
| `analyze(data)` | From a click in the standalone figure only. Sends `ask` with `extended: true` for up to two minutes. One such calculation can run at once. Check that the function exists on older apps. Discard results if the learner moved on. |
| `ask(data)` | A promise of the worker's answer to `ask`. It rejects with the app's words to show the learner: it is refused, or the worker failed |
| `python(code)` | From OpenMente 0.8.2, so see that `openmente.python` is there. Runs Python where it reaches nothing, code the learner typed too: a promise of what it leaves in `result` (plain JSON, 60,000 characters), within 3 seconds. The code: 30,000 characters. One run at a time in the whole app, and another is refused meanwhile: run them one after another, or in one. Give a whole number over 2^53 as text. It rejects with the app's words, or with Python's own last line. A fresh start each time. Never run a learner's code in the worker |
| `keep(state, words)` | Keeps this figure as it is now: there as `kept` when it is shown again, and as `latest` in the plugin's other figures. `words` is what the tutor is told: 2,000 characters, and over 4,000 nothing is kept |
| `record(id, data)`, `records()` | Keeps something for good, or removes it with `null`; a promise of all there are, the last kept first. An `id` is letters, digits, `-` and `_`, at most 40 |
| `onTutor(hear)` | For the figure in `start`: called with `"asked"` when the learner asks the tutor something with it open, and `"answered"` when that was answered. What they do next isn't all their own |
| `enlarge(ended)` | From the OpenMente after 0.6.0, so call it as `openmente.enlarge?.(…)`. The figure is shown large, over the page, until `enlarge(null)`. `ended` is called when the learner closes it from outside. Without it a `<dialog>` of the figure's own has the figure's room |
| `tell(data)`, `onTold(hear)` | What one figure says, the plugin's other figures on the page hear. They hear `null` when one of them is gone |

`ask`, `python`, `keep`, `record` and `records` need `"asks": true` on the kind.

- **Keep at every change.** The app closes when it closes. Never let something new take the place of what the learner finished.
- **Everything by keyboard too,** at 300 pixels wide, and in the dark (`dark`).
- **Don't grow under the learner's hand.** A conversation scrolls when a figure in it grows. Keep room for the longest of what will stand there.
- **`started`**: it is the one opened from the goal's page, and not one in a text.
- **`graded`**: it stands in a question that counts. Give nothing of the answer away.

A slider, a switch, playback through steps and a table that look alike in every plugin are in the [Simulation SDK](../packages/simulation-sdk). Use them where they fit:
[Blackjack's move to them](SIMULATIONS.md#migrations) says what did and what didn't.

## Exercises that count

`exercises` in the manifest: `{ "kind": "board", "task": "move", "topics": ["fork", "forks", "rook endgames"] }`, with the task among the kind's `tasks`. For a concept whose title holds one of
the topics (whole words, so write the plural too), in a goal the plugin is on for, and whose subject has no practice of its own, the app asks the plugin for the concept's practice, its checkpoint's questions and
one question of its lesson's check. A programming concept has coding problems of its own: there the plugin's are mixed in, about one for every two of those (OpenMente 0.8.2). No model is called for the plugin's. Each is:

```json
{
  "ask": "Black has just played Kh8. White to move: find the best move.",
  "block": "kind: chess.board\ntitle: White to move\nposition \"…\"",
  "key": { "moves": ["d5c7"] },
  "answer": "Nc7+",
  "solution": "1. Nc7+ Kd8 2. Nxa8. The idea: a fork.",
  "solved": "kind: chess.board\ntitle: The solution\nposition \"…\"\nmoves \"Nc7+ Kd8 Nxa8\"",
  "hints": ["Look for a fork."],
  "difficulty": 2
}
```

- **Only `ask` and `block` are shown before it is answered,** and `hints` one at a time. `key` goes back to `grade` and nowhere else. `solved` can be left out.
- **The figure is where it is answered.** `onShow` hands it `answer`, `{ given, isOpen }`: draw what was `given`, call `give` with a new answer while `isOpen`, and never say whether it is right. The page has the button that submits it.
- **An answer it can't read** is `null`: nothing is counted then.
- **It stands for years.** A problem is kept with its key and graded by whatever version of the plugin is there then: go on reading keys written before.
- **No topic that could mean something else.** One in an unrelated concept's title takes away the practice that concept had.
- **Know the answer.** It counts for or against the learner, with no second opinion. Where two answers are right, take both, or don't ask it.

## With the tutor

- **What the learner has open.** `start` puts a button on the goal's page: `{ "label": "Play chess", "block": "kind: chess.board\ntitle: …" }`. While it is open the tutor is told
  the figure's `words`, with what the worker's `facts` says of them, and that "what next?" is about it. With none open, it is told of the plugin's figure they used last, for an hour.
  So write `words` as you would tell a coach who can't see the screen: who the learner is in it, how it stands, and last what they look at now.
- **When a figure is shown.** The app tells every tutor, after what your plugin says, to answer in words when words answer the question, to offer a figure when one would still help, and to show one when it is
  asked for or the answer is a position, a line or a shape (D188). So `guidance` and `help` needn't say when: they say how.
- **Pointing.** `beside`, on the kind, tells the tutor how to point at the open figure. Chess has it write an ordinary board with the same position; that board finds the open one with `tell`,
  and has its arrows drawn there.
- **Asking.** `asking`, on the kind, tells tutors and the writers of lessons how a figure asks something that counts for nothing. Those who write practice, checks and exams aren't told. A lesson's writer is, and writes that lesson's own check too: so say in it that it is never for a graded question, and heed `graded` in the figure's page, which is what holds.
- **While a graded question is open** that the plugin could answer:
  - a tutor gets no facts, no checks and no tool that `givesAnswer`; guidance, figures and other tools stay. A lesson the learner asks for meanwhile gets no facts and no such tool, and is still checked.
  - `ask` and `python` are refused, with the reason. A lesson left at its check holds back that lesson's own figures only.
  - The figure in `start` goes on working, and the tutor is told of it: it is about no question. But not in help with the graded work itself.

## Its manifest

| Field | Most | |
|---|---|---|
| `contract` | | `3`. The app also runs `2`, which has no `exercises`, and `1`, which has no `asks`, `asking`, `beside` or `start` either. An app before 0.4 runs no `3`: a plugin that needs nothing of it says `2` |
| `id` | 48 | lower-case letters, digits and `-`, a letter first (so are the names of kinds and tools). It is in every lesson that uses a figure of it: never change it |
| `title` | 80 | |
| `subjects` | 12 of 60 | it is on for a goal whose text holds one of them |
| `about` | 240 | for the learner, in Settings |
| `guidance` | 1000 | |
| `tools` | 8 | `name`, `description` (400), `arguments` (`number`, `string` or `boolean`), `givesAnswer` |
| `kinds` | 8 | `name`, `help` (800), `tasks` (`[]`, or that of `exercises`), `asks`, `asking` (900), `beside` (900) |
| `start` | | `label` (24) and `block` |
| `exercises` | 120 topics of 40 | `kind`, `task`, `topics` (at least 3 characters each) |

A model reads `help`: name the rows, give one example of each, and say what never to do. What all plugins add to one call that doesn't change from call to call is at most 4,000 characters, and the list of tools 2,800 more;
the learner pays for each. Facts: 2,000. A line or facts that don't fit are left out whole, not cut. At most three plugins take part in a call. A message to or from the worker: 64 KB. A frame's program: 2 MB. A figure's block: 4,000 characters. A still: 60,000. What `keep` or `record` keeps: 40,000 each, and 1,000 records.

## Before it is published

1. **Run the kit** on the built folder: `node packages/gateway/scripts/conform.ts path/to/dist`. It opens the plugin's own figures and exercises in Chrome and says what doesn't hold: a picture that isn't
   the same twice, blocks and saves that break it, results the app would throw away, an answer that shows before it is given (it says when it can't tell), a control with no name, a figure the keyboard can't get into, that is wider than 300 or that asks the internet for something.
   Other figures to try go in a text file, as its second argument, with an empty line between two. Whether what the plugin says is true is for its own tests.
2. **Test the code** as any other, and try the figure in the app: by hand and by keyboard, narrow, dark, with the plugin turned off, and closed half way and opened again.
3. **Have a real model write with it.** What a model does with `help` can't be guessed. (It costs a little.)
4. **Every false note of a check is a bug.** Run it over right texts too.
5. **Sign and publish** it as in [`RELEASING.md`](RELEASING.md#releasing-a-plugin). People who have it are told that there is a newer version, and choose when to update: nothing is ever put in unasked.
