# OpenMente

**Your personal university.**

OpenMente is built around you: part university, part research library, part extension of your own mind.

![A lesson on gradients, Jacobians and Hessians for a goal of becoming an AI researcher: the math typeset, what you will be able to do by the end, and a first exercise on a loss function](docs/images/ai-lesson.png)

Name a subject, or hand it a textbook. OpenMente builds the whole course around you: a syllabus in the right order, a lesson for every step, problem sets, exams, and a tutor whose office hours never close. It does this for everyone in your house, from kindergarten to graduate study, and keeps a record of what each of you actually knows.

It runs on your computer, with the AI you choose.

**[Download OpenMente](https://github.com/mixedbits/open-mente/releases/latest)** for a Mac with Apple silicon, macOS 13 or later. It's free; you bring a key for an online AI, or a model that runs on your computer. On an Intel Mac, Windows or Linux, [run it from source](#develop). It is an early version: what the AI writes can be wrong.

## Turn anything into a course

Tell it what you want to learn, how much time you have and how far you want to go. You get a roadmap: concepts in the order they build on each other, grouped into milestones with checkpoints, fitted to your hours and your deadline.

- **Start from what you have.** A course syllabus, an exam outline, your notes, or a PDF textbook of up to 800 pages: the roadmap is built around it, and lessons teach from a PDF's pages and show its figures.
- **Bring a whole course.** A CSV of its lessons, links and files becomes the roadmap, in the course's own order, with its homework, exams and due dates.
- **Skip what you know.** A short starting-point check places you past it.
- **Big topics get their own roadmap.** A concept two goals share is studied once.

![The roadmap for becoming a junior quant: milestones from a math refresher to calculus and linear algebra and on to probability, with the lesson up next and a checkpoint after each milestone](docs/images/quant-roadmap.png)

## Lessons written for you

![A quantum mechanics lesson on the wavefunction: a graph of the amplitude and the probability density of a particle in a box, the key idea, and a margin note on a common slip](docs/images/quantum-lesson.png)

![An art history lesson: Monet's Impression, Sunrise shown as Figure 1, with what to look for in it, and the lesson's explanation beside a margin note](docs/images/art-lesson.jpg)

Each lesson says what you will be able to do by the end, then explains the idea in words written for you, pitched from where you stand. Questions check that it landed, and practice makes it stick. When reviews are due, a short warm-up comes first.

Lessons can be written ahead in the background while you study, so the next one is ready when you are. Art lessons show the works they discuss, and lessons draw figures where one teaches: diagrams, graphs, molecules and 3D shapes you can turn.

**Or be guided by the reading.** When a lesson has a reading of its own, such as a chapter of the course's PDF, the lesson can be that reading: its pages, what to look for in them and a check at the end, with the tutor beside you.

## How it teaches

OpenMente is built on what learning research says works, not on rereading and highlighting.

- **Lessons planned like a teacher would.** Each starts from a few objectives you can be tested on, then follows a proven structure: a hook, a problem to try before the explanation, worked examples, a check, practice, and a stretch task.
- **Effortful practice.** You recall, solve and explain instead of reading again. Flashcards come back on a spaced-repetition schedule, and due reviews open the next lesson.
- **Mixed practice.** Problems on earlier concepts are mixed into new practice, so you learn to tell which idea a problem needs.
- **Mastery before moving on.** Up next is always a concept whose prerequisites you have mastered, and mix-ups found in your answers come back until your work shows they're fixed.
- **Teach it to learn it.** Explain a concept to a simulated student who asks questions back, and see where your explanation has gaps.
- **Met where you are.** Each lesson is pitched to your level and age, and starts from what you already know.

### The learning science behind it

The frame is Benjamin Bloom's: **mastery learning**, where every learner moves on only once they've shown they know the step before, and his **2 sigma** report that students taught one-to-one with mastery checks did about two standard deviations better than in a conventional class. Larger studies since find smaller but real gains, and computer tutors that give feedback on each step come close to human ones (Nickow et al., 2020; VanLehn, 2011). A personal tutor for everyone was never affordable; OpenMente aims to be one. The parts come from the research on what makes learning stick:

| In OpenMente | Research it rests on |
|---|---|
| Lessons start from objectives you can be tested on, and every check serves one | Backward design (Wiggins and McTighe) |
| A structure chosen per concept: discover it (5E), be told and shown, or I do, we do, you do | The 5E model (BSCS); gradual release of responsibility (Pearson and Gallagher) |
| A problem to try before the explanation | Productive failure (Kapur) |
| Worked examples, then steps you complete yourself | Cognitive load theory and the worked-example effect (Sweller); faded examples (Renkl) |
| Recall, solve and explain instead of rereading | Retrieval practice and the testing effect (Roediger and Karpicke); the strategies rated most and least useful (Dunlosky et al.) |
| Reviews on a schedule that adapts to you | Spaced repetition, scheduled by FSRS |
| Earlier concepts mixed into new practice | Interleaved practice (Rohrer and Taylor) |
| Mix-ups taken on directly until your work shows they're fixed | Conceptual change and misconception research (Posner and colleagues) |
| Explain a concept to a simulated student | Learning by teaching (Roscoe and Chi; Fiorella and Mayer) |
| Pitched to your readiness, interests and age | Differentiated instruction (Tomlinson); the zone of proximal development (Vygotsky) |

## A tutor beside every lesson

![In a lesson on limits, the tutor explains a passage the learner highlighted, in two points with the math typeset](docs/images/tutor-highlight.png)

Select any passage and ask about it. The tutor explains with typeset math, and draws graphs and vectors to show what it means. Keep any reply as a note.

## Do the work, and see how it went

<img src="docs/images/phone.png" alt="The phone page: a check question answered on the phone, with its grade and feedback" width="280" align="right">

- **Answer your way.** Type, use the math editor, or photograph handwritten work with your phone.
- **Graded on the work.** Math answers are computed independently before you see them, programs are run, and multiple choice is checked against its key. Everything else is graded by a model against a rubric, with feedback that tells you what to try next. Ask for a second opinion, from a different model when you have one.
- **Worksheets.** Sets of checked problems to answer on screen, or to print as a PDF with an answer key.
- **Teach it back.** Explain a concept to a simulated student, and the explanation is graded.

Problem sets and exams cover math, science, Python programming, history, writing and art, with rubric-graded tasks for practical skills.

![A physics check question on displacement and distance, with the math typeset, a formula editor, and the cost beside Submit](docs/images/science-check.png)

<br clear="right">

### Homework, without the answers

Add an assignment as a PDF, photos or text. A PDF or photos open as their own pages, and a second tab has each question with a box for your work. The tutor asks what you tried, finds the step that goes wrong and explains the idea, and is held back from giving the answer. **Submit** gives you a score and shows where your answer goes wrong, never the solution. Homework grading is new, and works without an answer key, so it can be wrong.

## Know what you know

![The Standing page: your level in each subject, how far the next one is, and what to do to get there](docs/images/standing.png)

- **A mastery score for every concept,** computed by code from your graded answers and weighted toward your recent work. A model grades an answer; it never sets your score.
- **What you learn stays learned.** Mix-ups come back in the next lesson on that concept, flashcards follow spaced repetition, and earlier concepts return in later practice.
- **Standing** shows your level in each field on a ladder people recognize, from elementary school to researcher. Take an exam to back it up. A level is marked “needs review” when it goes too long without review.

## A plan that listens

![The tutor on a goal's page proposing to add a concept to the roadmap, with Apply to my roadmap and Not now](docs/images/plan-changes.png)

Ask the tutor on a goal's page why the plan is ordered as it is, or to change it: add a concept, drop one you haven't started, reorder, mark what you already know, or link a concept another goal already teaches. It proposes; nothing changes until you approve. Raise or lower the target, change your hours, or start over at any time.

## Plugins: play what you're learning

A model can talk about chess, but it can't be trusted to know which moves are legal. A plugin brings code that does. It gives lessons and the tutor boards and tables you can use, checks what the model writes, sets practice it grades itself, and gives you someone to play. The tutor sees the game you have open.

| Chess | Go |
|:---:|:---:|
| ![The chess plugin: a game against the engine after five moves, with the engine's last move marked, the moves so far, and Take back, New game and Resign](docs/images/plugin-chess.png) | ![The Go plugin: a 9×9 game against KataGo playing at 18 kyu, with KataGo's last stone marked](docs/images/plugin-go.png) |
| **Blackjack** | **Poker** |
| ![The blackjack plugin: a hand of 16 against a dealer's 2, with the coach saying that standing was right, why, and what each move is worth on average](docs/images/plugin-blackjack.png) | ![The poker plugin: a Texas Hold'em hand on the flop, with fold, call and raise, and the coach's pot odds for the last call](docs/images/plugin-poker.png) |

- **[Chess](plugins/chess).** Play an engine from 1000 to 3400 Elo, replay every game, and get an approximate rating. Practice is over 6,500 puzzles from real games.
- **[Go](plugins/go).** Play KataGo at a person's rank, from 20 kyu to 9 dan, on 9×9, 13×13 or 19×19, with a head start if you want one. Practice is over 500 problems.
- **[Blackjack](plugins/blackjack).** Every move is judged at once, with the reason and what it cost, and you can practice the hands you miss until you get them right. Go from simple rules to basic strategy to counting cards.
- **[Poker](plugins/poker).** Play six games, from Texas Hold'em to 2–7 Triple Draw, against a practice opponent. See the odds behind each call, replay your hands, or build one you saw and go over it.
- **[Algorithms and data structures](plugins/algorithms).** Step through sorting, searching, hashing, two pointers, sliding windows, lists, stacks, queues, trees and graphs with the Python beside each step, or make the moves yourself and be told at once whether the algorithm would.

The chess and Go opponents need a Mac with Apple silicon; elsewhere, their boards and practice still work.

Playing and practicing with them calls no model, so it costs nothing. Blackjack and poker are for practice chips only.

Add them in **Settings → Plugins**, or when one is suggested for your goal, then turn them on there. They download separately from the app and get their own updates. The app runs only official plugins, signed by MixedBits. To make one, see [Writing a plugin](docs/PLUGINS.md).

## One app for the whole house

![A 7th-grade math lesson on adding fractions: bars that show a half and a third, a classmate's mistake to test, larger colored headings, and a note that it was written for grade 7 and reads at about grade 7](docs/images/grade7-lesson.png)

Add a learner for each person: you, your kids, anyone you teach. Each has their own goals, level, standing, reviews and notebooks; switch between them in the sidebar. There is no sign-in.

Set a learner's school grade and everything is written for that age: lessons, problems, the tutor and the feedback. Younger learners get larger type, shorter lines and more color, and the youngest answer with a number, a word or a pick. A 7th grader studying for the state math exam gets fraction bars and a classmate's mistake to find, with examples from recipes and sports; an adult on a quant roadmap gets the theory. Each lesson notes the grade it was written for and the grade it reads at. Past school, choose College, Graduate school or Adult, and lessons are taught the way that level learns best, in every subject.

## Read with a tutor

Save a paper, an article or a web page into a research space. Read it as a clean copy, or switch to Original to see the page as it looked. Select a passage in either and ask the tutor about it, have it explained simply, or keep a note.

![A saved paper shown as the original page, with a passage selected and the menu to ask the tutor, explain simply or add a note; beside it the tutor answers from the section and points to it](docs/images/research-original.png)

The tutor answers from the text and marks its own explanations as its own. Any passage it points to is checked against the page. It suggests goals for understanding the material.

It can also change your copy for you: clean up a scan, join split words, keep only the English. Each change says what it did, with Undo and every earlier version a click away.

![Scanned sleep notes in the reader, after asking the tutor to keep only the English and clean up the copy: each change listed with Undo and Versions, and the copy now at version 3](docs/images/research-tutor-edit.png)

Highlight and take notes in lessons and in what you read; your notebooks collect them for each goal.

## The AI you choose

![The Models page: the main model, a model for each job (planner, tutor, grader, drills), and what a roadmap and a lesson cost with the models chosen](docs/images/models.png)

Use Claude, OpenAI, Gemini or OpenRouter, or run local models through Ollama, LM Studio or oMLX. Give each job its own model: a strong one to plan your roadmap, a cheap or local one for drills. The page shows what a roadmap and a lesson will cost with your choices.

## Know the cost before you click

![A roadmap in dark mode: the cost beside each Build lesson button, and a lesson queued to be written in the background](docs/images/queue-dark.png)

Every button that calls a model shows what the click will cost, in tokens for local models.

![The Usage page: this month's cost, tokens and model calls, the monthly budget with how much is used, and the cost of each day](docs/images/usage.png)

The Usage page shows what you've spent by day, goal, learner, job and model. Set a monthly budget: when it's reached, lessons stop being prepared ahead of time, and anything you start yourself keeps working.

## Your data stays with you

Your study lives on your machine: a SQLite database with readable Markdown files beside it, holding your goals, plans, progress and a daily journal. No account and no telemetry.

What goes out: your prompts (and a photo of handwritten work, or the PDF a goal is built from, if you send one) to the model provider you picked; the names of artworks a lesson shows, looked up at Wikipedia, Wikimedia Commons, the Art Institute of Chicago and the Met; the pages you ask it to save from a link; and, if you use OpenRouter or OpenAI, a download of OpenRouter's public model list. When every model you use runs on your computer, no prompt leaves it. Once a day, and when you open **Settings → Plugins**, it fetches a small list from this repository's releases on GitHub: the newest version of the app, and the plugins there are. Adding a plugin downloads it from there. Nothing about you is sent, and you can turn the daily look off in Settings.

**Any subject. Any age. Your computer, with the AI you choose.**

See [`docs/DESIGN.md`](docs/DESIGN.md) for the design and the log of every decision behind it, and [`PLAN.md`](PLAN.md) for the roadmap, status and known gaps.

## Architecture

OpenMente is a learning harness: the plan, the schedule and your record of what you know live in the app, around whichever model you choose, so you can swap the model and keep your progress.

Everything runs on one computer. The gateway is the only part that holds your data or talks to the outside; the
window, the phone page and the desktop shell are clients of it.

```mermaid
flowchart TB
  subgraph computer["Your computer"]
    shell["Desktop shell (Tauri)<br/>tray, launch at login,<br/>starts and stops the gateway"]
    web["Web UI (React)<br/>goals, lessons, practice, reading,<br/>worksheets, notebooks, standing, usage"]
    phone["Phone page (optional)<br/>answer or photograph work;<br/>a second screen, keeps none of your work"]

    subgraph gateway["Gateway (TypeScript: Node in dev, one Bun binary when shipped)"]
      api["HTTP API on 127.0.0.1<br/>also serves the web UI"]
      phonelink["Phone listener<br/>on the local network,<br/>only while a link is open"]
      planner["Planner<br/>roadmaps,<br/>changes you approve"]
      exams["Checks and exams<br/>starting-point checks, checkpoints,<br/>standing exams"]
      session["Sessions<br/>lesson writer, tutor,<br/>grading, scheduler"]
      packs["Subject packs<br/>math, science, programming,<br/>writing, history, art, skill:<br/>write problems, grade answers"]
      library["Library and research spaces<br/>sources, saved pages, papers,<br/>notebooks"]
      sheets["Worksheets and drawings<br/>PDF laid out with PDFKit,<br/>formulas drawn by MathJax"]
      models["Model layer<br/>providers, roles, fallbacks,<br/>every call priced"]
      verifier["Checker (wasmtime)<br/>Python and SymPy in WebAssembly:<br/>proves answers, runs code"]
      plugins["Plugins (optional)<br/>chess, Go, blackjack, poker,<br/>algorithms:<br/>facts, checks, figures, practice"]
      state["State<br/>learners, goals, mastery,<br/>evidence, reviews"]
    end

    db[("SQLite database<br/>~/.openmente/state")]
    files[("Readable Markdown and PDFs<br/>~/.openmente/workspace")]
  end

  cloud["Model provider you chose<br/>Claude, OpenAI, Gemini, OpenRouter"]
  local["Local models<br/>Ollama, LM Studio, oMLX"]
  lookups["Public lookups<br/>museum and Wikipedia pictures,<br/>pages you save to read"]

  shell -->|starts as a sidecar| api
  web <-->|HTTP on this computer| api
  phone <-->|a link for one page| phonelink
  phonelink --> api
  api --> planner
  api --> session
  api --> packs
  api --> exams
  api --> sheets
  api --> library
  planner --> models
  session --> models
  packs --> models
  exams --> models
  library --> models
  session --> verifier
  packs --> verifier
  models --> plugins
  api --> plugins
  packs --> plugins
  exams --> packs
  sheets --> packs
  planner --> state
  session --> state
  packs --> state
  sheets --> state
  exams --> state
  library --> state
  state --> db
  state --> files
  models -->|your prompts| cloud
  models --> local
  packs -->|names of artworks| lookups
  api -->|names of artworks| lookups
  library -->|pages you save| lookups
```

- **One gateway, several clients.** The desktop shell starts and stops the gateway, shows its web UI and passes on its reminders as notifications. The phone page is served by a
  second, small listener that exists only while a link is open, and passes answers on to the gateway.
- **Models write, code checks.** What a model writes, whether a roadmap, a lesson or a problem, is checked by code before you see it where
  the subject allows: math answers are recomputed with SymPy and programs are run, in a sandbox. Mastery is computed by code from
  graded answers, never by a model.
- **Plugins know one subject each.** A plugin is a program the gateway asks for facts, checks, figures and practice; it can't call a model or
  change your record. Its figures run in a sealed frame with no network.
- **Your data stays here.** The database and the readable files are on your disk. What goes out: your prompts, to the model
  provider you chose, unless every model is local; the artwork lookups and the pages you save from a link; if you use
  OpenRouter or OpenAI, a request for OpenRouter's public model list; and, once a day unless you
  turn it off, and when you open Settings → Plugins or add one, requests to GitHub for the list of versions and the plugin.

## Layout

| Path | What |
|---|---|
| `packages/gateway` | The long-lived gateway, in TypeScript. Runs on Node in dev; compiled to a single Bun binary for the desktop app. |
| `packages/checker` | The math checker: Python and SymPy built for WebAssembly, run by a small Rust program on wasmtime, a fresh instance per check. |
| `packages/plugin-sdk` | The types a plugin and the gateway share. |
| `packages/simulation-sdk` | Playback and controls that plugins can share. |
| `packages/sketch` | A small drawing language that a model writes and code draws. |
| `plugins/` | The official plugins: chess, Go, blackjack, poker and algorithms. Each is released on its own. |
| `apps/web` | Web UI in React and Vite, served by the gateway. |
| `apps/desktop` | Tauri v2 shell: starts the gateway as a sidecar, tray icon, launch at login. |
| `e2e/` | The end-to-end run and the script that attaches its screenshots to a PR. |
| `docs/` | Design doc, positioning, example goals and the README's pictures (`docs/images/`). |
| `marketing-assets/` | Pictures of the app for marketing. |

## Develop

Requires Node 24.11+, pnpm, a current Rust toolchain and Python 3.10+. The math checker (`packages/checker`) is built
with them the first time `pnpm dev` or the tests run.

```sh
pnpm install
pnpm dev            # gateway on :18790 + web UI: open the address it prints (it has the launch's token)
pnpm test
pnpm typecheck
pnpm desktop:dev    # run the desktop app
pnpm dist           # build OpenMente.app + .dmg, unsigned

# Seed a demo goal with concepts, evidence and review cards into a scratch home and render its files
OPENMENTE_HOME=/tmp/om-demo pnpm --filter @openmente/gateway seed:demo
```

Learner state lives in `~/.openmente/state/openmente.sqlite`; readable files are rendered to
`~/.openmente/workspace/goals/<slug>/`: `GOAL.md`, `PLAN.md`, `LEARNER.md`, `journal/` and more, such as worksheet PDFs.
Run from source, the math checker downloads SymPy once, on first use; the desktop app ships it.

The gateway runs on Node in dev and on Bun when shipped, so avoid native Node addons in it.

### Run a plugin from source

```sh
pnpm --filter @openmente/plugin-chess build
OPENMENTE_PLUGINS="$PWD/plugins/chess/dist" pnpm dev
```

A plugin run this way needs no signature. [Writing a plugin](docs/PLUGINS.md) has the rest.

### Your API key for development (`.env.local`)

Copy `.env.local.example` to `.env.local`, which is git-ignored, and set `ANTHROPIC_API_KEY`. `pnpm dev` and
`pnpm e2e` read it, so development and end-to-end runs use Claude instead of slow local models.

### End-to-end runs and PR screenshots

```sh
pnpm e2e                                        # real app in headless Chrome, real Claude models; default Haiku 5.5, a few cents
pnpm e2e --planner anthropic/claude-opus-5-5    # strong planner, cheap everything else
pnpm e2e --science                              # a science goal; also --programming, --history, --writing, --art, --skill
pnpm e2e --assess                               # extra steps: --assess, --standing-exam, --connections
pnpm pr:screenshots --pr <n>                    # attach the latest run's screenshots to a PR
pnpm pr:screenshots --pr <n> --only 03b,08a     # only the shots whose names contain these
```

`pnpm e2e` needs Google Chrome, or `E2E_CHROME` set to a Chromium. It uses a throwaway OpenMente home, so your real
goals are never touched, and walks profile → goal → roadmap → study session: lesson, check, practice, wrap-up.
Screenshots, `api.log`, `gateway.log` and the generated workspace land in `e2e/results/<run>/`.
`pnpm pr:screenshots` commits the PNGs to the `pr-assets` branch, which holds images only and is never merged, and
adds a Screenshots section to the PR description. UI pull requests should include one.

### Gateway ↔ desktop contract

The desktop app starts the gateway with `OPENMENTE_PORT=0`, `OPENMENTE_WEB_DIR=<bundled web UI>`,
`OPENMENTE_EXIT_ON_STDIN_CLOSE=1`, `OPENMENTE_CHECKER` and `OPENMENTE_CHECKER_DIR`, which point at the bundled math
checker's program and its files, and `OPENMENTE_TOKEN`, a token made for the launch that every `/api` request must
carry (header `X-OpenMente-Token`).
The gateway prints `OPENMENTE_READY {"port":N,"version":"…"}` on stdout once, when it is listening, and the
shell then loads `http://127.0.0.1:N/#t=<token>`. Later it prints an `OPENMENTE_NOTIFY {"title":"…","body":"…"}` line for
each reminder, which the shell shows as a notification.

### Unsigned builds on macOS

A build of your own (`pnpm dist`) isn't signed. The first time you open it, right-click the app → **Open**.

## License

Copyright 2026 MixedBits, LLC. OpenMente is licensed under the [Apache License 2.0](LICENSE); see [NOTICE](NOTICE).
