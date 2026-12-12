#!/usr/bin/env sh
# Cases for scripts/check-release-type.sh: whether a commit type is allowed for
# a given list of changed paths.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
fail=0

# check <pass|fail> <subject> <paths...>
check() {
	expected=$1
	subject=$2
	shift 2
	if printf '%s\n' "$subject" | sh "$here/check-release-type.sh" "$@" >/dev/null 2>&1; then
		got=pass
	else
		got=fail
	fi
	if [ "$got" != "$expected" ]; then
		echo "FAIL: '$subject' on $*: expected $expected, got $got" >&2
		fail=1
	fi
}

check fail "fix: typo" README.md
check fail "feat: add job" .github/workflows/ci.yml
check fail "perf: faster" internal/api/session_test.go
check fail "fix: fixture" internal/api/testdata/request.json
check fail "fix: spec" cmd/hush-hush/web/e2e/journey.spec.ts
check fail "fix: unit test" cmd/hush-hush/web/src/lib/api.test.ts
check fail "fix: component test" cmd/hush-hush/web/src/routes/page.svelte.spec.ts
check fail "fix: runner" cmd/hush-hush/web/playwright.config.ts
check fail "fix: real server" integration/container_test.go
check fail "feat!: rewrite" CONTRIBUTING.md
check fail "fix(hooks): order" lefthook.yml scripts/hook-tool.sh
check fail "fix(deps): tools" package.json bun.lock
check fail "fix: example" compose.yaml
check pass "fix: nil check" internal/api/session.go
check pass "feat(cli): flag" cmd/hush-hush/main.go
check pass "feat(web): page" cmd/hush-hush/web/src/routes/+page.svelte
check pass "fix(deps): bump svelte" cmd/hush-hush/web/package.json cmd/hush-hush/web/bun.lock
check pass "fix(api): schema" api/openapi.yaml
check pass "fix(deps): bump" go.mod go.sum
check pass "fix(docker): base image" Dockerfile
check pass "fix(docker): base image" Dockerfile.release
check pass "fix: archive name" .goreleaser.yml
check pass "fix: licence shown in the app" LICENSE
check pass "feat: flag" README.md internal/api/session.go
check pass "docs: typo" README.md
check pass "chore(main): release 1.2.3" CHANGELOG.md .release-please-manifest.json
check pass "test: cover" internal/api/session_test.go
check pass "Merge branch 'main' into x" README.md
check pass "fix: empty"

check fail "fix: web readme" cmd/hush-hush/web/README.md
check fail "fix: agent notes" cmd/hush-hush/web/AGENTS.md

# The hook: an amend keeps the subject, so it's judged with HEAD's files too.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
(
	unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE
	cd "$tmp"
	git init -q -b main .
	git config user.name test
	git config user.email test@example.com
	git config core.hooksPath /dev/null
	mkdir internal
	echo a >internal/a.go
	git add -A
	git commit -qm "feat: a"
	echo b >README.md
	git add README.md
	echo "feat: a" >msg
	sh "$here/release-type-hook.sh" msg >/dev/null 2>&1 || {
		echo "FAIL: an amend adding docs to a shipping commit was refused" >&2
		exit 1
	}
	echo "fix: b" >msg
	if sh "$here/release-type-hook.sh" msg >/dev/null 2>&1; then
		echo "FAIL: a new docs-only fix: was let through" >&2
		exit 1
	fi
) || fail=1

exit "$fail"
