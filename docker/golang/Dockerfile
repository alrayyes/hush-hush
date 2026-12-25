# Not built into anything shipped. It pins the image scripts/hook-tool.sh runs,
# in a file the dependency bot reads. It matches the root Dockerfile's builder,
# which Dependabot bumps in the same pull request (.github/dependabot.yml), and
# scripts/test-ci.ts fails when any copy disagrees.
FROM golang:1.27.5-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e
