#!/usr/bin/env bash
# Holds the prose this repository owns to house style.
#
# One script rather than a block in the workflow and a copy in the hook, so
# the hook and CI cannot end up checking different files or disagreeing about
# what is worth failing on.
#
# Vale runs from the image .github/vale/Dockerfile pins (scripts/vale.sh), and
# that image carries the Google and proselint styles, so there is nothing to
# fetch first.
#
# Not under .github/ despite the workflow that calls it too. A git hook is the
# main caller, and filing hook infrastructure under .github/ is what suggests
# it only runs in CI.
set -uo pipefail

cd "$(dirname "$0")/.."

# The prose this repository wrote. A bare `vale .` also reads the generated
# changelog, Claude Code's own installed skill/command definitions, sv's
# generated AI-tooling prompt under cmd/hush-hush/web/ (npx sv add
# ai-tools), and holds all of them to house rules they were never written to.
files=$(git ls-files '*.md' | grep -v '^CHANGELOG.md$' | grep -v '^\.claude/' \
  | grep -v '^cmd/hush-hush/web/AGENTS\.md$' | grep -v '^cmd/hush-hush/web/\.claude/' \
  | grep -v '^cmd/hush-hush/web/build/CHANGELOG\.md$')

# An empty list means something upstream broke, not that there is nothing to
# check - see lint-mechanics.sh for the failure mode this avoids.
if [ -z "$files" ]; then
  echo "no markdown files found to check - git ls-files returned nothing" >&2
  exit 1
fi

echo "Checking:"
echo "$files"

# VALE_REPORT is where CI wants a copy for the job summary. Locally there is
# nowhere to put one, and the terminal already has it.
# shellcheck disable=SC2086
scripts/vale.sh --output=line $files | tee "${VALE_REPORT:-/dev/null}"

# Errors are the tier worth failing on — a misspelt product name, or a term
# this repository has already decided how to spell. Warnings are advice, and
# style advice that blocks a commit teaches people to skip the hooks.
#
# Decided by a second run rather than by reading the output above: the line
# format prints file, position, rule and message and no severity at all, so
# grepping it for ":error:" matched nothing and this could not fail however
# wrong the prose was.
# shellcheck disable=SC2086
if ! scripts/vale.sh --minAlertLevel=error --output=line $files >/dev/null; then
  echo "Vale reported errors"
  exit 1
fi
