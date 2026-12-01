#!/usr/bin/env bash
# Tests when scripts/lint-prose.sh fetches Vale's style packages, against a
# stand-in for scripts/vale.sh that logs its calls and "syncs" empty styles.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# The script edits git's global config; keep that out of the real one.
export HOME="$tmp"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

repo="$tmp/repo"
mkdir -p "$repo/scripts"
cp "$here/lint-prose.sh" "$repo/scripts/"
cat >"$repo/scripts/vale.sh" <<'STUB'
#!/usr/bin/env bash
if [ "$1" = sync ]; then
  echo sync >>calls
  [ -z "${SYNC_FAILS:-}" ] || exit 1
  mkdir -p styles/Google styles/proselint
else
  echo lint >>calls
fi
STUB
chmod +x "$repo/scripts/vale.sh"
echo '# Title' >"$repo/README.md"
echo 'Packages = https://example.test/v1.zip' >"$repo/.vale.ini"
git -C "$repo" init -q
git -C "$repo" add -A

run() {
  rm -f "$repo/calls"
  "$repo/scripts/lint-prose.sh" >"$tmp/out" 2>&1
}
synced() { grep -qx sync "$repo/calls"; }
linted() { grep -qx lint "$repo/calls"; }

run || fail "a fresh clone should lint"
{ synced && linted; } || fail "a fresh clone should sync and lint"

run || fail "synced styles should lint"
if synced; then fail "an unchanged Packages line shouldn't sync"; fi
linted || fail "synced styles should still lint"

echo 'Packages = https://example.test/v2.zip' >"$repo/.vale.ini"
run || fail "a changed pin should lint"
[ "$(head -n 1 "$repo/calls")" = sync ] || fail "a changed Packages line should sync before linting"

echo 'Packages = https://example.test/v3.zip' >"$repo/.vale.ini"
if SYNC_FAILS=1 run; then fail "a failed sync should fail the run"; fi
if linted; then fail "a failed sync shouldn't lint against old styles"; fi
run || fail "the run after a failed sync should lint"
synced || fail "a failed sync should be retried"

# A sync that fails may have replaced some styles already, so going back to the
# last good pin has to fetch again too.
echo 'Packages = https://example.test/v4.zip' >"$repo/.vale.ini"
if SYNC_FAILS=1 run; then fail "a failed sync should fail the run"; fi
echo 'Packages = https://example.test/v3.zip' >"$repo/.vale.ini"
run || fail "the reverted pin should lint"
synced || fail "a reverted pin after a failed sync should sync"

echo "ok: lint-prose.sh"
