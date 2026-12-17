#!/usr/bin/env bash
# The coverage page links back to the reports page. ReportGenerator has no such
# link, so ci.yml's coverage-page job adds one with link-coverage-back.sh.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
workflow="$here/../.github/workflows/ci.yml"
fixture=$(mktemp)
trap 'rm -f "$fixture"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

printf '<!DOCTYPE html>\n<html><head></head>\n<body class="x"><h1>Summary</h1></body></html>\n' >"$fixture"
"$here/link-coverage-back.sh" "$fixture" || fail "link-coverage-back.sh failed"
"$here/link-coverage-back.sh" "$fixture" || fail "a second run failed"
[ "$(grep -c 'href="../"' "$fixture")" -eq 1 ] || fail "want exactly one link to ../"

printf '<p>no body tag</p>\n' >"$fixture"
if "$here/link-coverage-back.sh" "$fixture" 2>/dev/null; then
  fail "a page with no <body> tag passed"
fi

grep -q 'scripts/link-coverage-back.sh _go-coverage-page/index.html' "$workflow" ||
  fail "$workflow: want a step that runs link-coverage-back.sh"
