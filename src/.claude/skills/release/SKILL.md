---
name: release
description: Release TeensyROM Suite - version bump, CHANGELOG notes, the product page, Package Test, tag, GitHub Release checks, the Homebrew formula, and publishing Trom Agent to tr-plugin-marketplace
user-invocable: true
disable-model-invocation: true
---

# Release TeensyROM Suite

This skill releases TeensyROM Suite: it bumps the version, writes the release notes, tests the packages, tags the release, checks what the release workflow published, publishes the Homebrew formula, and publishes Trom Agent to `tr-plugin-marketplace`.

## Prerequisites

- Every feature going into the release is merged to `main`. The release prep itself (the bump, the notes and any doc updates) goes through a PR in Step 1
- You must have the new version number ready (e.g., `1.0.0`, `1.0.0-alpha.1`, `2.1.0-beta.2`)
- Follow semantic versioning: `MAJOR.MINOR.PATCH` or `MAJOR.MINOR.PATCH-prerelease`
- `gh` is signed in as a repository admin: Step 5 pushes the Homebrew formula to `main`, past its required `Browser Tests` check

## Pre-flight

- Everything going into the release is merged to `main`.
- The tag equals `<Version>` in `src/apps/Version.props`. The `validate` job of `release.yml` fails otherwise.
- `CHANGELOG.md` has a section for the version (Step 1). `release.yml` publishes it as the release notes; the `validate` job fails when it is missing or empty.
- `Package Test` is green on the commit being tagged (Step 2).

## Process

### Step 1: Bump Version and Write the Notes

When `Version.props`, the plugin version and the `CHANGELOG.md` section already carry the version (as for `1.0.0-beta.1`), skip the bump and the notes and go on to *Update the product page*, then Step 2.

Ask the user for the new version number, then update the `<Version>` element in the shared version file. It stamps both the engine (`TeensyRom.Api`) and the CLI (`TeensyRom.Cli`), so there is one place to bump:

**File**: `src/apps/Version.props`

```xml
<Version>NEW_VERSION_HERE</Version>
```

The `trom-agent` plugin is versioned with the tool suite, so the same version goes in two more places in this repo: `"version"` in `src/plugins/trom-agent/claude/.claude-plugin/plugin.json`, and the line `Agent version: NEW_VERSION_HERE` under `## Version` in `src/plugins/trom-agent/claude/skills/trom/SKILL.md` (the agent version marker). A CLI test covers the manifest and the marker and fails when either drifts from `Version.props`. The copy in `tr-plugin-marketplace` moves to the new version in Step 7, after the release is out.

Example versions:
- Stable release: `1.0.0`, `1.2.3`, `2.0.0`
- Pre-release: `1.0.0-alpha.1`, `1.0.0-beta.1`, `2.0.0-rc.1`

#### Find what shipped

Cover every user-facing change since the last release, not only the area the user names; they won't remember it all. Read each squashed commit since the last tag (`git log v{previous}..origin/main`, with each commit's body), and the rad-orc portfolio and project docs for what each one delivered. Check a feature against the shipped code before describing it.

#### Write the release notes

Write the release notes at the top of `CHANGELOG.md` (repo root), under a heading of this shape:

```markdown
## [{version}](https://github.com/MetalHexx/TeensyROM-Suite/releases/tag/v{version}) - {YYYY-MM-DD}
```

If `CHANGELOG.md` has a `## [Unreleased]` section, fold its notes into this new version heading and remove the `[Unreleased]` heading; `changelog-section.sh` only extracts `## [<version>]` sections.

Everything under it, up to the next `## [` heading, becomes the GitHub release body (`.github/scripts/changelog-section.sh` extracts it); use `###` and lower inside.

Market the release: clean, professional and a little exciting, without going overboard.

- **Sell each section.** Group by product area, with the user's headline feature first. Each `###` section opens with one or two sentences that sell it, then two to five short bold-led bullets of what a user gets, with `---` between sections.
- **Frame it as new, not as a fix.** Never imply a problem users didn't have: no "recovers on its own" for something that never broke, and no "smoother" that suggests the old version was choppy. Polish reads as a streamlined interface and workflow.
- **Claim only what ships.** Don't present a feature beyond what it does (video capture is not video streaming), and put a feature under the product area it was built for (the secure address supports running the suite on a Raspberry Pi).
- **Stay at feature level.** Say what a user can now do, not how it works inside: no internal component names (the DJ Mixer's timing helper is "reworked timing"), test, bench or measurement figures, settings ranges, flag and command lists, or install fine print.
- **Link each feature.** The bold lead of every bullet links to its section in the user docs, as an absolute URL (`https://github.com/MetalHexx/TeensyROM-Suite/blob/main/docs/<page>.md#<heading>`), because the notes are read on the GitHub release page.
- **Leave out the small stuff**: no catch-all *Also New* section, and no *Upgrade Notes* for retired controls or changed defaults. Keep an upgrade note only for a change the user must act on, such as a moved port or a fresh start.
- **Never name internal work.** No rad-orc project or portfolio names (such as `ASID-DJ-22`), no iteration or phase titles, and no review or bench language. This holds for the notes, the docs and the release PR's title and description.
- **Leave out internal changes**: CI, skills, refactors and tests.
- **No counts that drift**: the DJ Mixer plays through "real C64s", not "two" or "one or two".

End with this:

````markdown
### Update
- Already on a suite release: `trom update` (`trom update --check` only looks).
- Installed with Homebrew: `brew update && brew upgrade teensyrom-suite`. If Homebrew says the tap isn't trusted, run `brew trust --tap` with the tap name Homebrew prints, then upgrade again. Existing taps are not trusted automatically, and an old install's tap may be `metalhexx/teensyrom-web`.
- Fresh install on a Mac: `brew tap MetalHexx/TeensyROM-Suite https://github.com/MetalHexx/TeensyROM-Suite`, then `brew trust --tap metalhexx/teensyrom-suite`, then `brew install teensyrom-suite` and `trom ui`.
- Fresh install on Windows, Linux or a Raspberry Pi: download the package below, unpack it and run `cli/trom ui` (`cli\trom ui` on Windows).

### Downloads
- Windows x64: `TeensyROM-Suite-{version}-win-x64.zip`
- Linux x64: `TeensyROM-Suite-{version}-linux-x64.tar.gz`
- Linux ARM64 (Raspberry Pi with a 64-bit OS): `TeensyROM-Suite-{version}-linux-arm64.tar.gz`
- macOS: install with Homebrew, above. The `osx-arm64` and `osx-x64` packages are the ones Homebrew installs.

Docs: https://github.com/MetalHexx/TeensyROM-Suite/blob/main/docs/getting-started.md
````

#### Bring the user docs up to date

When a feature in the notes is missing from `docs/` or the README, or the docs describe something that has changed, update them in the same PR. Keep them high level, like the rest of each page: what a feature lets you do and where to find it, in a sentence or two. Leave out internals, numbers and ranges, edge cases, and labels a user doesn't need. User docs describe features only: no troubleshooting, tips, roadmap or known issues.

#### Update the product page

Take every user-facing change since the last release (the same list the changelog is written from) and decide what the page in `src/site/page/` needs: a card, a section, a screenshot, the How it works diagram, the DJ Mixer rig, a TV channel, or the Get it facts. The [product-page skill](../product-page/SKILL.md) holds the bar and the procedure for any page edit. Page edits follow the rules in `src/site/AGENTS.md`: features only, at feature level, no internal project names, no counts that go stale, no version written by hand, and the AI tool Trom Agent runs in is never named.

- Show the changes on the local preview: start `node src/site/tools/site.mjs dev --offline` in the background, then open `http://127.0.0.1:8087/TeensyROM-Suite/` and `__dev/preview` (three widths side by side). Get the user's approval, stop the preview server this step started (the background process, by its PID), then run `node src/site/tools/site.mjs build && node src/site/tools/site.mjs check`.
- "No page change needed" is a stated outcome in the release PR description, never a skipped step.
- When a changed feature has made a screenshot on the page wrong, say which one and ask the user for a new one. Make the site's copy by the recipe, privacy look and covers list in the Images section of `src/site/AGENTS.md`.
- The page changes merge with the release PR and go live when the release is published, not before: the Pages workflow holds while `src/apps/Version.props` is ahead of the newest release, and publishes when the release workflow finishes.
- The version, the date and the download links on the page are stamped by the Pages build from the newest release, never written by hand. Two things make that happen: Settings → Pages has Source set to GitHub Actions (`gh api repos/MetalHexx/TeensyROM-Suite/pages` answers, not 404), and `.github/workflows/pages.yml` is on `main`. Check both before the release is cut.

#### Open the release PR

Put the doc updates, the version bump and the notes on a release branch, and open a PR so the user can review them on GitHub:

```bash
git switch -c release/{version} origin/main
git add docs/ README.md src/site/  # the doc and product page updates, if any
git commit -m "docs: ..."
git add src/apps/Version.props src/plugins/trom-agent/claude/.claude-plugin/plugin.json src/plugins/trom-agent/claude/skills/trom/SKILL.md CHANGELOG.md
git commit -m "chore: bump version to {version}"
git push -u origin release/{version}
gh pr create -R MetalHexx/TeensyROM-Suite --base main --head release/{version} --title "Release {version}: changelog, version bump and docs" --body-file <file>
```

The PR description lists the notes' sections and the docs it touches, at the same level as the notes, and names the product page changes or says none were needed. Fold the user's corrections into the branch, and go to Step 2 once they have merged it.

### Step 2: Run Package Test on main

`Package Test` (`.github/workflows/package-test.yml`) builds the packages and installs them: through a real Homebrew install on macOS (arm64 and x64), from the tarball on Linux (x64 and ARM64) and from the zip on Windows, each smoke-tested with `.github/scripts/package-smoke.sh`. It runs on pull requests that touch packaging, and on demand. Run it on `main`:

```bash
git fetch origin && git rev-parse origin/main    # {sha}, the commit to release
gh workflow run package-test.yml -R MetalHexx/TeensyROM-Suite --ref main
gh run list -R MetalHexx/TeensyROM-Suite --workflow package-test.yml --event workflow_dispatch --commit {sha} -L 1 --json databaseId,status,createdAt
gh run watch <run-id> -R MetalHexx/TeensyROM-Suite --exit-status
```

The new run takes a few seconds to appear; until then the list is empty or shows an earlier run at the same commit (its `createdAt` is before the dispatch). Tag `{sha}` only when the new run passes.

### Step 3: Create Git Tag

Tag the commit Package Test passed on, then push the tag to trigger the release workflow. Ask the user to confirm the tag first, and say in the same question that Step 5 pushes the Homebrew formula commit straight to `main`, so one yes covers both.

```bash
git tag v{version} {sha}
git push origin v{version}
```

### Step 4: Watch the Release Workflow

The workflow builds the 5 packages and creates the GitHub Release. It does not touch the Homebrew formula (Step 5 does). It takes about 15-20 minutes. Give the user the run's URL, `https://github.com/MetalHexx/TeensyROM-Suite/actions/runs/<run-id>`.

```bash
gh run list -R MetalHexx/TeensyROM-Suite --workflow release.yml --branch v{version} --commit {sha} -L 1 --json databaseId,status,createdAt
gh run watch <run-id> -R MetalHexx/TeensyROM-Suite --exit-status
```

A tag push runs with the tag as its branch. Wait for the run to appear; after a retry, the newest run is the one to watch.

### Step 5: Check the Release and Publish the Formula

Once the workflow finishes, `gh release view v{version}` shows:
- Title: `TeensyROM Suite v{version}`
- Tag: `v{version}`
- Pre-release flag (if the version contains `-`)
- The 5 platform packages (each holds `README.txt`, `api/` and `cli/`)
- The notes: the version's `CHANGELOG.md` section

To change the notes afterwards, edit `CHANGELOG.md` on `main`, then republish the section:

```bash
bash .github/scripts/changelog-section.sh {version} > notes.md && gh release edit v{version} --notes-file notes.md && rm notes.md
```

#### Publish the Homebrew formula

Once the release looks right, publish its formula (every release, pre-releases included):

```bash
bash .github/scripts/publish-formula.sh {version}
```

It reads the two macOS checksums from the release, updates `Formula/teensyrom-suite.rb` on a temporary checkout of `origin/main`, then commits and pushes it to `main`. Your own checkout is not touched, and `--dry-run` shows the change without pushing. The release workflow can't do this: `main` requires the `Browser Tests` check, which an admin's push bypasses and the workflow's token can't. Until the formula is published, Homebrew stays on the previous release.

### Step 6: Post-Release Checks

1. `gh release view v{version} --json assets`: exactly the 5 assets, each with a `digest` (`sha256:<hex>`).
2. The `chore: update Homebrew formula for v{version}` commit from Step 5 is on `main`, with the version, both `sha256` values and `TeensyROM-Suite` URLs set.
3. Download one package from the release page and smoke-test it. Point `TEENSYROM_DATA_DIR` at a temp folder, unpack, run `cli/trom --version` (prints `trom {version}`) and `cli/trom ui --no-open --json`, then `cli/trom api stop`.
4. From an older install, `trom update --check` reports the new release. On `1.0.0-beta.1`, the first release with `trom update`, run it on the new install instead: it reports current.
5. On a Mac with Homebrew: `brew update && brew upgrade teensyrom-suite`, then `trom --version`.
6. The product page: once the release workflow finishes, the `Pages` workflow runs. Find it with `gh run list -R MetalHexx/TeensyROM-Suite --workflow pages.yml -L 1` and wait for it to finish. Then `https://metalhexx.github.io/TeensyROM-Suite/` shows the release the page selects beside Download: the new version (except that a pre-release published after a stable release leaves the page on the newest stable), with its date, and the Windows, Linux and Raspberry Pi links download that release's packages. If the run failed on the release lookup, re-run it.

### Step 7: Publish Trom Agent to tr-plugin-marketplace

Run this after every release: Trom Agent's version moves in lockstep with the suite. The marketplace repo is `MetalHexx/tr-plugin-marketplace` (local clone `C:\dev\src\tr-plugin-marketplace`). Its `main` changes only by pull request.

1. In the clone: `git fetch`, then `git switch -c publish/trom-agent-{version} origin/main`.
2. Make `plugins/trom-agent/claude/` identical to this repo's `src/plugins/trom-agent/claude/` at the release tag: copy it over and delete files the source no longer has. `.claude-plugin/plugin.json` and the `Agent version:` marker in `skills/trom/SKILL.md` already carry the release version.
3. In `.claude-plugin/marketplace.json`, set `"version"` on the `trom-agent` entry to the release version.
4. Bring the descriptions up to date with `docs/trom-agent.md`: the `description` in `marketplace.json`, the plugins table in the root `README.md`, and *What it does*, *How it works* and *Where the source lives* in `plugins/trom-agent/README.md`. Name the products as the docs do (Trom UI, Trom API, Trom Terminal), link `https://github.com/MetalHexx/TeensyROM-Suite`, and drop any build-from-source text: the skill installs and updates the suite from releases and Homebrew.
5. Commit, push the branch and open a PR. Merge after review.
6. After the merge, in Claude Code: `/plugin marketplace update tr-plugin-marketplace`, update or reinstall `trom-agent@tr-plugin-marketplace` from `/plugin`, and restart the session. `/plugin` then lists `trom-agent` at the release version.

## Example Workflow

```
User: /release
Agent: What version would you like to release? (e.g., 1.0.0 or 1.0.0-alpha.1)
User: 1.2.0
Agent: [Reads every commit since the last tag, drafts the 1.2.0 section of CHANGELOG.md and any doc updates, bumps the versions, opens the release PR]
Agent: The 1.2.0 notes and doc updates are in PR #123. Anything to change?
User: Merged.
Agent: [Runs Package Test on main and waits for it]
Agent: Package Test passed on abc1234. Tag v1.2.0 there, and push its Homebrew formula to main once the release is up?
User: Yes.
Agent: [Creates and pushes tag v1.2.0, watches the release workflow]
Agent: [Release published with the CHANGELOG.md notes] https://github.com/MetalHexx/TeensyROM-Suite/releases/tag/v1.2.0
Agent: [Checks the release, then runs publish-formula.sh 1.2.0]
Agent: [Runs the post-release checks, then opens the tr-plugin-marketplace PR for trom-agent 1.2.0]
```

## Important Notes

- The version in `src/apps/Version.props` MUST match the git tag version (without the `v` prefix)
- The plugin version (`plugin.json` and the agent version marker in `plugins/trom-agent/claude/skills/trom/SKILL.md`) MUST match `Version.props`. The marketplace copies catch up in Step 7
- Pre-release versions (containing `-`) are automatically marked as pre-release in GitHub
- The workflow builds self-contained executables - no .NET SDK required to run them
- Every artifact holds `README.txt`, `api/` (the engine: `TeensyRom.Api[.exe]`, `appsettings.json`, `wwwroot/`, `Assets/`) and `cli/` (`trom[.exe]`, one file). The CLI finds the engine at `../api/TeensyRom.Api[.exe]`
- **Contract with `trom update`**: the asset names below and each asset's GitHub `digest` (`sha256:<hex>`) are read by `trom update`. It picks the newest release with an asset for its platform and refuses a download whose SHA-256 doesn't match, or that has no `digest`. Don't rename assets or attach them by hand. Drafts are ignored
- Artifacts are automatically attached to the release:
  - `TeensyROM-Suite-{version}-win-x64.zip`
  - `TeensyROM-Suite-{version}-osx-x64.tar.gz`
  - `TeensyROM-Suite-{version}-osx-arm64.tar.gz`
  - `TeensyROM-Suite-{version}-linux-x64.tar.gz`
  - `TeensyROM-Suite-{version}-linux-arm64.tar.gz`

## Error Handling

If the version bump fails, tag creation fails, or workflow fails:
1. Check git status and resolve conflicts
2. Verify version format is valid semver
3. Ensure tag doesn't already exist
4. Check GitHub Actions logs for build errors

If you need to retry:
1. If the release was created, delete it first (ask the user): `gh release delete v{version} -R MetalHexx/TeensyROM-Suite --yes`
2. Delete the tag: `git tag -d v{version}` and `git push origin :refs/tags/v{version}`
3. Fix the issue
4. Recreate the tag and push
5. Publish the formula after the new release (Step 5), even if you already had: rebuilt packages have new checksums

`publish-formula.sh` says why when it fails. Nothing else in the release depends on it, so fix the cause and run it again.

## Technical Details

- Workflow file: `.github/workflows/release.yml` (jobs `validate`, `build`, `release`). `build` calls the reusable `.github/workflows/build-packages.yml`, which builds Trom UI once and then one package per platform with `.github/scripts/package.sh`
- Homebrew formula: `.github/scripts/publish-formula.sh` (Step 5), which runs `.github/scripts/update-formula.sh` to set the version and checksums and point the URLs at `TeensyROM-Suite`
- Pages workflow: `.github/workflows/pages.yml` (triggers: `workflow_run` of Release, page-only pushes to `main`, and `workflow_dispatch`). It holds while `src/apps/Version.props` is ahead of the newest published release, so the product page goes live with the release
- Version source: `src/apps/Version.props` (imported by the engine and the CLI projects)
- Build platforms: win-x64, osx-x64, osx-arm64, linux-x64, linux-arm64
- Build time: ~15-20 minutes (parallel matrix builds)
- Artifact retention: 5 days in GitHub Actions, permanent in Releases
- Repository: MetalHexx/TeensyROM-Suite

## Related

- **Local test release** (no tagging/CI): the `release-local` skill (`.claude/skills/release-local/SKILL.md`)
- **Packaging, the formula and the workflows in depth**: the `distribution` skill
- **Product page, its preview loop and the Pages workflow**: `src/site/AGENTS.md`
