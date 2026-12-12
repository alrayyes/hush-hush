#!/usr/bin/env sh
# The pre-push secret scan must catch a secret in an outgoing commit, with or
# without an upstream, and pass a clean one.
set -eu
src=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE
cd "$tmp"
git init -q -b main origin.git --bare
git clone -q origin.git work 2>/dev/null
cd work
git config user.name test
git config user.email test@example.com
git config core.hooksPath /dev/null
mkdir -p scripts docker/gitleaks
cp "$src/scripts/hook-tool.sh" "$src/scripts/secret-scan-push.sh" scripts/
cp "$src/docker/gitleaks/Dockerfile" docker/gitleaks/
git add -A
git commit -qm base
git push -q origin main
git checkout -q -b topic
echo clean >file
git add file
git commit -qm clean
./scripts/secret-scan-push.sh >/dev/null 2>&1 || {
  echo "FAIL: a clean outgoing commit was refused" >&2
  exit 1
}
# The same with an upstream, so a refusal below means a caught secret and not a
# broken scan.
git branch -q --set-upstream-to=origin/main
./scripts/secret-scan-push.sh >/dev/null 2>&1 || {
  echo "FAIL: a clean outgoing commit was refused with an upstream" >&2
  exit 1
}
git branch -q --unset-upstream
# Built from parts, so this file holds nothing a scanner would flag.
printf 'token = "%s%s"\n' ghp_ 9fK2mQ7xLp4RtV8sWn3BcY6dHj1GzA5eUo0T >file
git commit -qam leak
for upstream in without with; do
  [ "$upstream" = with ] && git branch -q --set-upstream-to=origin/main
  if ./scripts/secret-scan-push.sh >/dev/null 2>&1; then
    echo "FAIL: a secret got through $upstream an upstream" >&2
    exit 1
  fi
done
echo "ok   the pre-push secret scan covers the outgoing commits"
