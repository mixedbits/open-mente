# Moving this package to its own repository

Temporary: written for the step that moves the engine out of the monorepo it was prototyped in, and deleted once
that is done. It lists what moves, what does not, what each file still takes from the monorepo, and the packages
the new repository is meant to have.

## What moves

| Path | What it is |
|---|---|
| `src/` | the engine and its unit tests |
| `runtime/` | the player (`player.ts`) and the player with the engine (`mount.ts`) |
| `examples/`, `examples/motion/` | specs written by hand |
| `examples/live/`, `examples/live3d/` | specs a model wrote in the live runs, kept to test against |
| `conformance/` | the suite, its cases and its runner |
| `schema/figure.v1.schema.json` | the JSON Schema, generated |
| `HELP.md`, `SPEC.md`, `CONFORMANCE.md`, `README.md` | the model's help, the format, the suite, the package |
| `scripts/` except `exp-live.ts` | bench, generators, and the browser checks |
| `package.json`, `tsconfig.json`, `tsconfig.node.json` | to be rewritten as below |

The schema's `$id` is `https://raw.githubusercontent.com/mixedbits/figurefactory/main/schema/figure.v1.schema.json`:
the file has to be at `schema/figure.v1.schema.json` at the **root** of the new repository, on its `main` branch,
for that address to answer. If the package ends up in a subfolder there, the schema file still goes at the root (or
the `$id` changes before anything is published).

## What does not move

- **`scripts/exp-live.ts`**: excluded. It is the script of the live experiment and is built on the host project:
  it imports eight modules of the host's model gateway (its configuration schema, its list of providers and their
  prices, its streaming runtime, the system prompt of the host's assistant, its reply limit, a rule of the drawing
  language this engine replaces, and a type of its store) and reads credentials from the host's home directory. It
  cannot be made neutral by editing: a live check for the new repository is a new, small script that takes any
  endpoint and a key from the environment, and belongs to the step that builds the tool definition and its host
  example.
- **This file.**
- **The branch's history.** Every commit carries its author's name and e-mail addresses (one of them a machine's
  local host name), and a co-author trailer that names the assistant that wrote it. The new repository is public
  from its first commit and is to hold no personal text and no model or provider names outside setup notes: the
  files should arrive as one new commit, not as this history.
- **The experiment notes** of the live runs are documents of the host project, not of this package. If any are
  wanted in the new repository they need the same reading for names of models and providers first.

## What each file still takes from the monorepo

| File | What it takes | What it needs to stand alone |
|---|---|---|
| `package.json` | its name is scoped to the host project; `"private": true`; no `devDependencies` (TypeScript, the test runner, Node's types and the browser driver are the monorepo root's); `main` and `exports` name `.ts` sources | the new name; its own `devDependencies` (`typescript`, `vitest`, `@types/node`, `playwright-core`, `vite`); `engines` (Node 24.11 or later, as the root has: the scripts run `.ts` files directly); `packageManager`; a build to `.js` and `.d.ts` with `exports` for the entry points below; `files`; `repository`; drop `private` when it is first released |
| `tsconfig.json`, `tsconfig.node.json` | `"extends": "../../tsconfig.base.json"` | the base's eleven compiler options written into them (`target` ES2023, `module` and `moduleResolution` NodeNext, `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions`, `noEmit`, `skipLibCheck`, `isolatedModules`) |
| `scripts/motion-runtime.ts` | loads the bundler from the host's web app (`createRequire` on `../../../apps/web/package.json`) | `vite` as its own `devDependency`, imported directly |
| `scripts/mount-test.ts`, `png.ts`, `motion.ts`, `turn3d.ts`, `measure-widths.ts` | `playwright-core` from the root, and a Chromium that Playwright installed in the user's cache | `playwright-core` as a `devDependency`; a line in the README on installing the browser; a CI step that installs it |
| `scripts/shots.ts`, `scripts/motion.ts` | default output folders under `/tmp/engine-…` | nothing; they are not home paths. Worth an output folder inside the repository that is ignored |
| tests (`src/**/*.test.ts`) | no configuration of their own: `vitest run` from the root's installation; they find their files from `import.meta.url` | nothing but the `devDependency` |
| (root) `pnpm-workspace.yaml`, `pnpm-lock.yaml` | the workspace lists `packages/*`; its build permissions and its override are for other packages | a lockfile of its own; a workspace file only once there is more than one package |
| (root) `.github/workflows/ci.yml` | the `js` job runs every package's `typecheck` and `test` | a workflow of its own: `typecheck`, `test`, `conformance`, and `mount-test` with a browser installed |
| (root) `.node-version`, `.gitignore`, `.gitattributes` | Node 24 | copies |
| (root) `LICENSE`, `NOTICE` | Apache-2.0, as `package.json` says | copies, with the notice rewritten for the new project |
| (root) `AGENTS.md`, `PLAN.md` | the host's working rules and roadmap | its own, with the rows of the plan that are done in the new repository |

Nothing under `src/`, `runtime/` or `conformance/` imports from outside the package, and nothing there reads the
environment, the network or a file outside the package. The engine has no runtime dependencies.

## A reading for what should not be public

Read for: personal names, names of models and of model providers, home paths, keys and tokens, and words that only
mean something in the host project.

- No personal name, no model or provider name, no home path and no key is in any file that moves.
- `exp-live.ts` named none either, but is excluded for what it imports.
- Two comments spoke of the host's own roles; they now speak of whoever is looking and of the host a run was made
  for.
- `examples/live` and `examples/live3d` are text a model wrote for generic subjects (a neuron, a volcano, a URL
  shortener). They say nothing of who asked or which model answered.
- `src/diagram.ts` recognises the names of some well-known products (databases, queues, clouds) in a node's label to
  choose its icon. They are words a spec may contain, not parties to this project.
- The package's name in `package.json` is the one thing that names the host, and changes with the move.

## The packages the new repository is meant to have

Only the first exists now.

| Package | Holds | Depends on | Exists |
|---|---|---|---|
| **core** (the unscoped name) | the engine, and the player as a second entry point | nothing | yes, as this package |
| command-line tool | `render`, `help [kind]`, `check` | core; the rasteriser if installed | no |
| MCP server | `draw`, `help`, `examples` over stdio | core; the command-line tool or the rasteriser; an MCP library | no |
| PNG rasteriser | SVG to PNG, optional | a rasterising library, to be chosen for its licence and its size | no |
| Markdown and web-component renderers | a remark plugin, a markdown-it plugin, a web component for a fenced `figure` block | core | no |

The skill is a folder that holds short instructions and the command-line tool, and the tool definitions with the
schema are data: neither needs a package of its own beyond what is above.

Entry points of core, as the code is laid out today:

| Entry | File | What it gives | Needs a page |
|---|---|---|---|
| `.` | `src/index.ts` | `renderFigure`, `needsRevision`, `parseSpec`, `normalise`, `checkSpec`, `FIGURE_SCHEMA`, `FIGURES_HELP`, `FIGURES_BRIEF`, `LIMITS`, `FORMAT_VERSION`, the themes | no |
| `./player` | `runtime/player.ts` | `mount` for a result of the engine (never SVG as text): plays steps, turns a 3D figure | yes |
| `./mount` | `runtime/mount.ts` | the player with the engine at hand: `mount` also takes a spec | yes |
| `./schema.json` | `schema/figure.v1.schema.json` | the schema as a file | no |

Today `package.json` exports `.` and `./mount` only; `./player` and the schema file are to be added with the build.

## Left for the steps after the move

- The help by kind (`help(kind)`, each kind's instructions on their own) is not split out: `HELP.md` is one text.
- The schema has not been checked against the draft's meta-schema by an outside validator, nor reduced for
  constrained-output modes that support part of JSON Schema: both belong to the step that ships the tool
  definitions. The package checks the schema with its own small checker, which a test holds to the keywords the
  schema uses.
- A provider-neutral live check, as said above.
