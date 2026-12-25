# Releasing

Everything people download is on this repository's [releases](https://github.com/mixedbits/open-mente/releases). There are three kinds:

| Release | Tag | What it holds | Marked |
|---|---|---|---|
| **The app** | `v0.2.0` | The installer for each system, `SHA256SUMS` | **Latest** |
| **A plugin** | `chess-v0.1.0` | That version's archive for each system | not Latest |
| **The plugin list** | `plugins` | `catalogue`, the signed list the app reads | not Latest |

People read the first two. The third is for the app: its one file is replaced each time a plugin is released. **Latest** is always the app, so
`releases/latest` is the link to give someone.

## Versions

`MAJOR.MINOR.PATCH`, for the app and for each plugin on its own. A plugin's version has nothing to do with the app's.

- **PATCH:** only fixes.
- **MINOR:** something new. Before 1.0, also anything that changes how an existing thing works.
- **MAJOR:** 1.0 is when we ask people who don't know us to rely on it. After it, a change that needs something of the learner.

A version is never published twice with other files: a mistake is fixed with a new version. A trial version of the app is `v0.2.0-beta.1`, marked as a pre-release.

## When

When there is something worth having, not by the calendar. A fix for lost work, wrong grading or security goes out by itself, as soon as it is ready.

## Releasing the app

1. **Choose** the version, and set it where it is written: `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/Cargo.toml` and `Cargo.lock`, `packages/gateway/src/server.ts` and
   the `package.json` of the gateway, the web app and the desktop app. One PR, merged.
2. **Test** on that commit: every test; the installer opened on a Mac with a copy of real data from the version before; a first start with none.
   If the plugins' contract changed (`PLUGIN_CONTRACT`), keep the one before in `PLUGIN_CONTRACTS`, and the plugins people have go on working. One that needs the new contract is offered to the new app only.
3. **Build, sign and have Apple check it**, from the private signing repository: `openmente.sh <checkout> --send`.
4. **Write the notes** from [the template](../.github/release-templates/app.md).
5. **Make a draft release** with the tag on that commit and the files. Read it through, download the installer from it and open it.
6. **Publish**, marked Latest. The owner does this, or says so for that release.
7. **Tell the apps that are out there**, once the release is public: `publish.ts … --app 0.2.0 "What it brings, in a sentence."`, from the released commit and starting from the published `catalogue`, and replace
   `catalogue` in the `plugins` release. Each app learns of it within a day. (0.1.0 doesn't look: people who have it have to be told another way.)

## Releasing a plugin

1. **Choose** the version, in its `plugin.json` and `package.json`. One PR, merged.
2. **Test**: its tests, and a lesson written with it by a real model when what it tells models changed.
3. **Build** it on or for each system, any program in it signed and checked by Apple first.
4. **Sign, pack and list**: `packages/plugin-sdk/scripts/publish.ts`, starting from the published `catalogue`. Where the key is and what it is called: the private signing repository's README.
5. **Publish its release** with notes from [the template](../.github/release-templates/plugin.md), not marked Latest. The app doesn't offer it yet.
   Then look: `gh release list` must still say **Latest** beside the app. GitHub marks a new plugin release in spite of `--latest=false` (chess 0.4.1, blackjack 0.1.0); `gh release edit v0.5.0 --latest`, with the app's newest tag, puts it back.
6. **Replace `catalogue`** in the `plugins` release. From then on the app offers it. Add it in the app to see that it does.
   GitHub has no way to replace a file: upload the new one as `catalogue-2`, delete the old, then rename the new, so that there is none only for a moment (the app then says that
   the list couldn't be fetched, and goes by the one it has). The address may give the old file for some minutes more. Keep a copy of the old file on your computer until the new one answers there.

The commands, for chess 0.4.1 from a clean checkout of the merged commit. `$W` is a new folder outside the repository, `$W/notes.md` in it the notes written from the template, and `$KEY` the key file:

```sh
pnpm install --frozen-lockfile && pnpm --filter @openmente/plugin-chess build
node plugins/chess/scripts/browser.mjs                              # try what was built
cp -R plugins/chess/dist $W/chess-0.4.1
gh release download plugins -p catalogue -D $W/list                 # the list as it is published now
cp $W/list/catalogue $W/catalogue-before
node packages/plugin-sdk/scripts/publish.ts $W/list $KEY openmente-1 $W/chess-0.4.1    # sends nothing; prints the new list
gh release create chess-v0.4.1 $W/list/chess-0.4.1-darwin-arm64.tar.gz --target "$(git rev-parse HEAD)" \
  --title "Chess plugin 0.4.1" --notes-file $W/notes.md --latest=false
gh release list                                                     # Latest is the app

gh release download plugins -p catalogue -O - | cmp - $W/catalogue-before    # says nothing, or stop: see below
cp $W/list/catalogue $W/catalogue-2 && gh release upload plugins $W/catalogue-2
ID=$(gh api "repos/{owner}/{repo}/releases/tags/plugins" --jq .id)
gh api "repos/{owner}/{repo}/releases/$ID/assets" --jq '.[] | "\(.id) \(.name)"'
gh api -X DELETE "repos/{owner}/{repo}/releases/assets/<id of catalogue>"
gh api -X PATCH "repos/{owner}/{repo}/releases/assets/<id of catalogue-2>" -f name=catalogue
curl -sfL https://github.com/mixedbits/open-mente/releases/download/plugins/catalogue | cmp - $W/list/catalogue
```

If the published list isn't `catalogue-before` any more, another session released meanwhile, and replacing the list would drop its release. Download the list again into `$W/list` with `--clobber`,
copy it to `catalogue-before` and run `publish.ts` again. The archive comes out the same, so its release stays.

The list is good for a year (`publish.ts` prints until when). Publish it again before then, even with nothing new, or nobody can add or update a plugin.

## When something is wrong

- **The app:** a new PATCH. If the bad one loses work, take its files off its release, and say so at the top of its notes. A newer version may have changed the learner's data
  so that an older one can't open it, so "go back to the last version" is never the advice: a fix is.
- **A plugin:** withdraw the version (`publish.ts … --withdraw chess@0.1.0`) and replace `catalogue`. An app stops running it within a day (0.1.0 only when the plugins' page is opened),
  and goes back to the version before if it has it. Then a new PATCH.
- **A plugin signing key lost or known to someone else:** give every plugin a new version signed with the second key, and publish the list with that key too. Then release an app
  whose keys are the second one and a new one. In that order: an app takes only what its own keys signed.

## What the notes say

- **For the learner, first.** What they can do now, in their words. No PR numbers, file names or names of parts of the code in the first sections.
- **What is known not to work** is said plainly, before someone finds it.
- **Anything that costs money, sends something out or changes their data** has a line of its own.
- **No promises** of what comes next or when.
