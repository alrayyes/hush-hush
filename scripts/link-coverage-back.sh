#!/usr/bin/env bash
# Adds a link back to the reports page to a generated coverage page.
# ReportGenerator's page has none, and a visitor shouldn't land on a bare tool
# page. Safe to run twice: it skips a page that already has the link.
set -euo pipefail

page=${1:?usage: link-coverage-back.sh <index.html>}

if grep -q 'data-reports-link' "$page"; then
  exit 0
fi

# sed, not perl: the Alpine image that runs `bun run test:ci` has no perl.
sed -i 's|<body[^>]*>|&\n<p data-reports-link style="margin:8px 12px;font:14px sans-serif"><a href="../">\&larr; All reports</a></p>|' "$page"

grep -q 'data-reports-link' "$page" || {
  echo "link-coverage-back: no <body> tag in $page" >&2
  exit 1
}
