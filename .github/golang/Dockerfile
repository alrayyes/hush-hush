# Not built into anything shipped. It pins the image scripts/hook-tool.sh runs,
# in a file the dependency bot reads. It matches the root Dockerfile's builder,
# which Dependabot bumps in the same pull request (.github/dependabot.yml), and
# scripts/test-ci.ts fails when any copy disagrees.
FROM golang:1.27.4-bookworm@sha256:4fa7c968ba93f1635670522dbb01a2c78150443e1385746924566079f36570ea
