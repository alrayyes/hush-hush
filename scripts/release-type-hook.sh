#!/usr/bin/env sh
# The commit-msg half of check-release-type.sh: judges the staged files. A
# message that keeps HEAD's subject is read as an amend, so HEAD's files count
# too. CI judges every commit on its own (lint-commits.sh).
#
# usage: release-type-hook.sh <commit message file>
set -eu

subject=$(head -n 1 "$1")
files=$(git diff --cached --name-only)
if [ "$subject" = "$(git log -1 --format=%s 2>/dev/null)" ]; then
	files="$files
$(git diff-tree --no-commit-id --name-only -r --root HEAD)"
fi

set -f
# shellcheck disable=SC2086 # one path per word
printf '%s\n' "$subject" | sh "$(dirname "$0")/check-release-type.sh" $files
