# Not built into anything shipped. It pins the image scripts/hook-tool.sh runs,
# in a file the dependency bot reads. It matches the root Dockerfile's builder,
# which Dependabot bumps in the same pull request (.github/dependabot.yml), and
# scripts/test-ci.ts fails when any copy disagrees.
FROM golang:1.27.5-bookworm@sha256:d4287285014a0f2664e06158c254c19ac707abbdc2120e66cf6a5b6b6d29ed8f
