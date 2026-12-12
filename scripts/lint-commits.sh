#!/bin/sh
# Lints every commit in <base>..<head>. Dependabot writes body lines longer
# than commitlint allows and can't be told to wrap them, so only the subject
# of its commits is linted. Everyone else's whole message is, and their type is
# held to the files the commit changes (check-release-type.sh).
#
# usage: lint-commits.sh <base> <head>
set -eu

dependabot='49699333+dependabot[bot]@users.noreply.github.com'
commits=$(git rev-list --reverse "$1..$2")
failed=0

for sha in $commits; do
	format=%B
	config=.commitlintrc.json

	if [ "$(git log -1 --format=%ae "$sha")" = "$dependabot" ]; then
		format=%s
		# Where a repository relaxes the rules for Dependabot's titles.
		if [ -f .commitlintrc.dependabot.json ]; then config=.commitlintrc.dependabot.json; fi
	else
		files=$(git diff-tree --no-commit-id --name-only -r "$sha")
		set -f
		# shellcheck disable=SC2086 # one path per word
		git log -1 --format=%s "$sha" | sh "$(dirname "$0")/check-release-type.sh" $files || failed=1
		set +f
	fi

	git log -1 --format="$format" "$sha" | bunx commitlint --config "$config" --verbose || failed=1
done

exit "$failed"
