#!/usr/bin/env sh
# Scans the commits about to leave. lefthook has no conditional, so the
# fallback for a branch with no upstream lives here (rules/secrets.md).
set -eu
cd "$(git rev-parse --show-toplevel)"
if git rev-parse --verify -q '@{u}' >/dev/null 2>&1; then
  base='@{u}'
else
  base=origin/main
fi
exec ./scripts/hook-tool.sh gitleaks git --redact --no-banner --log-opts="$base..HEAD" .
