# Working on OpenMente (for agents)

The design and decisions are in [`docs/DESIGN.md`](docs/DESIGN.md); the roadmap and status are in [`PLAN.md`](PLAN.md).

## What reaches the learner, and how

- **A merge reaches nobody by itself.** The installed app changes with a new app; a plugin (`plugins/*`) changes with a new version of
  that plugin. The app's installer holds no plugins, so it never brings a plugin fix: say so when asked for one.
- **To find what is installed:** `~/.openmente/plugins/<id>/<version>`. Of several versions, the newest that is signed, unchanged and not
  withdrawn runs. The installed app runs signed plugins only. To try one that isn't
  released, run the app from source with `OPENMENTE_PLUGINS` ([writing a plugin](docs/PLUGINS.md)).
- **To release:** follow [Releasing](docs/RELEASING.md), step by step. Only when the owner says to publish. The signing keys are
  described in the private signing repository, never here.

## Pull requests

- One PR per step, branched from `main` and opened against `main`. Update `PLAN.md` in the same PR.
- A separate agent reviews the diff; fix what it confirms before merging.
- **Code PRs:** merge (merge commit) once CI (`js`, `desktop`) passes.
- **Docs-only PRs** (only `PLAN.md`, `docs/` or other Markdown files): **don't wait for CI**. Merge
  after the review: `gh pr merge <n> --merge --admin`.
- Commits pushed after a PR merges aren't in it: open a new PR for them.
- Several sessions may work in this repo at once. If the main checkout is on someone else's
  branch or has their uncommitted changes, work in your own `git worktree` from `origin/main`
  instead of switching branches under them.
