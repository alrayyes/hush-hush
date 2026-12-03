# Not built into anything shipped. It pins the image scripts/hook-tool.sh runs,
# in a file the dependency bot reads. It matches the root Dockerfile's builder,
# which Dependabot bumps in the same pull request (.github/dependabot.yml), and
# scripts/test-ci.ts fails when any copy disagrees.
FROM golang:1.27.4-bookworm@sha256:ce59b41415e2524ae99926fe1f37ce48ba8c194dcbd2a56a65436cdcefa2bd34
