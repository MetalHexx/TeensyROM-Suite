#!/usr/bin/env bash
# Publishes the Homebrew formula for a release to main.
#
#   publish-formula.sh <version> [--dry-run]
#
# Reads the checksums of the two macOS packages from the GitHub release, rewrites the formula with
# update-formula.sh on a temporary checkout of origin/main, then commits and pushes it. The caller's
# own checkout is not touched. Needs git and gh.
#
# Run it after the release exists, as someone who can push to main: main requires the browser tests,
# which a repository admin can bypass and the release workflow's token cannot.
#
# Only the version in Version.props on main can be published, so an old release is not put back by
# mistake. --dry-run shows the change for any release and pushes nothing.
set -euo pipefail

repo=MetalHexx/TeensyROM-Suite
formula=Formula/teensyrom-suite.rb

die() { echo "publish-formula.sh: $*" >&2; exit 1; }

[[ $# -eq 1 || ($# -eq 2 && "$2" == --dry-run) ]] || die "usage: publish-formula.sh <version> [--dry-run]"
version=$1
dry_run=${2:-}
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || die "invalid version '$version'."

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

# The sha256 GitHub records for one macOS package of the release.
checksum() {
  local asset="TeensyROM-Suite-$version-$1.tar.gz" digest
  digest=$(gh release view "v$version" -R "$repo" --json assets \
    --jq ".assets[] | select(.name == \"$asset\") | .digest" | tr -d '\r') ||
    die "could not read release v$version."
  [[ "$digest" == sha256:* ]] || die "release v$version has no sha256 digest for $asset."
  echo "${digest#sha256:}"
}

sha_arm=$(checksum osx-arm64)
sha_x64=$(checksum osx-x64)

git fetch --quiet origin main
work=$(mktemp -d)
trap 'git worktree remove --force "$work" 2>/dev/null || rm -rf "$work"' EXIT

# autocrlf off: the formula is checked out and committed with the line endings the repository stores.
in_work() { git -C "$work" -c core.autocrlf=false "$@"; }
git -c core.autocrlf=false worktree add --quiet --detach "$work" origin/main

if [[ -z "$dry_run" ]]; then
  current=$(grep -o '<Version>[^<]*' "$work/src/apps/Version.props" | head -n 1 | sed 's/<Version>//')
  [[ "$version" == "$current" ]] ||
    die "main is on version $current, not $version. Use --dry-run to look at another release."
fi

bash "$work/.github/scripts/update-formula.sh" "$work/$formula" "$version" "$sha_arm" "$sha_x64" > /dev/null

if in_work diff --quiet -- "$formula"; then
  echo "The formula on main is already current for v$version."
  exit 0
fi

if [[ -n "$dry_run" ]]; then
  in_work --no-pager diff -- "$formula"
  echo "Dry run: nothing was pushed."
  exit 0
fi

in_work commit --quiet -m "chore: update Homebrew formula for v$version" -- "$formula"
in_work push origin HEAD:main ||
  die "the push to main failed. If main moved, run this again."
echo "Published the formula for v$version to main."
