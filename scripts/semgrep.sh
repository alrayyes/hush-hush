#!/usr/bin/env sh
# The security pass over the Go and web code. CI and the pre-push hook both run
# this, so they scan the same paths with the same rule sets.
set -eu
exec "$(dirname "$0")/hook-tool.sh" semgrep semgrep scan \
  --config p/javascript --config p/typescript --config p/golang \
  --metrics=off --error --timeout 30 internal cmd scripts
