#!/usr/bin/env bash
# Grammar, spelling and the phonetic article, over the prose this repository
# owns. The tier with a right answer, so it fails rather than advises.
#
# Runs ltex-cli-plus from the image .github/ltex/Dockerfile pins, the same one
# in the pre-push hook as in CI. A machine needs Docker and nothing else: no
# archive to download, no JDK to find, no fallback when Docker is missing.
set -uo pipefail

cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  echo "lint-mechanics needs docker: ltex-cli-plus runs from its pinned image" >&2
  exit 1
fi
image=$(grep -oE -m 1 'ghcr\.io/alrayyes/ltex-cli-plus:[^[:space:]]+@sha256:[0-9a-f]{64}' .github/ltex/Dockerfile) || true
if [ -z "$image" ]; then
  echo "no ltex-cli-plus image pinned by tag and digest in .github/ltex/Dockerfile" >&2
  exit 1
fi

# CHANGELOG.md is written by the release job, .claude/ is Claude Code's
# own installed skill/command definitions, and cmd/hush-hush/web/AGENTS.md
# plus its own nested .claude/ are sv's generated AI-tooling prompt
# (npx sv add ai-tools) - none of it is this repo's authored prose to
# correct.
files=$(git ls-files '*.md' | grep -v '^CHANGELOG.md$' | grep -v '^\.claude/' \
  | grep -v '^cmd/hush-hush/web/AGENTS\.md$' | grep -v '^cmd/hush-hush/web/\.claude/' \
  | grep -v '^cmd/hush-hush/web/build/CHANGELOG\.md$')

# An empty list means something upstream broke (git, the working directory,
# ls-files itself) - not that there is nothing to check. Failing loudly here
# is what stops that from being misread as "ltex found grammar or spelling
# problems" further down, which is a different failure with a different fix.
if [ -z "$files" ]; then
  echo "no markdown files found to check - git ls-files returned nothing" >&2
  exit 1
fi

echo "Checking:"
echo "$files"

# shellcheck disable=SC2086
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work:ro" -w /work \
  --entrypoint /usr/local/bin/ltex-cli-plus "$image" \
  --client-configuration=.ltex.json $files
status=$?

# ltex-cli-plus exits 3 when it finds something, not 1. Testing for a specific
# code would pass a failing document, so this tests for non-zero.
if [ $status -ne 0 ]; then
  echo "ltex found grammar or spelling problems (exit $status)" >&2
  exit 1
fi
