#!/bin/sh
# Checks lint-commits.sh against a throwaway repository, with the real
# commitlint and this repository's config.
set -eu

cd "$(dirname "$0")/.."

# A hook run from a linked worktree exports GIT_DIR, and git obeys it over the
# directory it is told to work in.
for var in $(git rev-parse --local-env-vars); do unset "$var"; done

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q "$tmp/repo"
# Commits go to the throwaway repository while commitlint still runs here.
export GIT_DIR="$tmp/repo/.git" GIT_WORK_TREE="$tmp/repo"
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
export GIT_AUTHOR_NAME=test

bot='49699333+dependabot[bot]@users.noreply.github.com'
person=person@example.invalid
long="Bumps a dependency in a directory whose name alone is long enough to take this line past the limit of 100."

commit() { # <author email> <subject> <body>
	GIT_AUTHOR_EMAIL=$1 git commit -q --allow-empty --no-verify -m "$2" -m "$3"
	git rev-parse HEAD
}

base=$(commit "$person" "chore: start" "Nothing yet.")

expect() { # <pass|fail> <what> <base> <head>
	if sh scripts/lint-commits.sh "$3" "$4" >"$tmp/out" 2>&1; then got=pass; else got=fail; fi
	if [ "$got" != "$1" ]; then
		echo "FAIL: $2: expected $1, got $got" >&2
		cat "$tmp/out" >&2
		exit 1
	fi
}

only() { # <pass|fail> <what> <author email> <subject> <body>
	git reset -q --hard "$base"
	expect "$1" "$2" "$base" "$(commit "$3" "$4" "$5")"
}

only pass "a long body line from Dependabot" "$bot" "ci: bump a thing" "$long"
only fail "a long body line from anyone else" "$person" "ci: bump a thing" "$long"
only pass "a good commit from anyone else" "$person" "ci: bump a thing" "Short."
only fail "a bad subject from Dependabot" "$bot" "Bumped a thing" "Short."

# Only where a repository relaxes the rules for Dependabot's titles.
if [ -f .commitlintrc.dependabot.json ]; then
	subject="ci: bump a dependency in a directory whose name alone is long enough to take this line past the limit of 100"
	only pass "a long subject from Dependabot" "$bot" "$subject" "Short."
	only fail "a long subject from anyone else" "$person" "$subject" "Short."
fi

git reset -q --hard "$base"
commit "$bot" "ci: bump a thing" "$long" >/dev/null
commit "$person" "ci: adjust the bump" "$long" >/dev/null
expect fail "a person's long line on a Dependabot branch" "$base" "$(commit "$bot" "ci: bump again" "$long")"

# The type is held to the commit's own files.
touching() { # <author email> <subject> <path>
	git reset -q --hard "$base"
	echo x >"$GIT_WORK_TREE/$3"
	git add "$3"
	commit "$1" "$2" "Short."
}
expect fail "a fix that ships nothing" "$base" "$(touching "$person" "fix: typo" README.md)"
expect pass "a fix that ships something" "$base" "$(touching "$person" "fix: bump" go.mod)"
expect pass "a Dependabot fix, whatever it touches" "$base" "$(touching "$bot" "fix: bump" README.md)"

expect fail "a range git can't read" "$base" 0000000000000000000000000000000000000001

echo "lint-commits: ok"
