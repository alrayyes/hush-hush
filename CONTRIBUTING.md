# Contributing

This file is for whoever changes this codebase. The [README](README.md) is
for whoever runs it.

## Getting set up

- **Go 1.27 or newer** — for editor/IDE tooling (`gopls`, `go build`/`go test`
  run by hand) and the container-integration test, which needs a real Go
  toolchain outside the hooks. Not required for the hooks themselves; see
  below.
- **[Docker](https://docs.docker.com/get-docker/)**, running. Every hook tool
  runs from a pinned container image, the same one CI runs, so a machine
  installs none of them: golangci-lint, the Go toolchain behind the Go hook
  commands (`golangci-lint fmt`/`run`, `go mod edit -fmt`, `go test`),
  hadolint, gitleaks, goreleaser, Vale and `ltex-cli-plus`. Each image is one
  `FROM` line in `docker/<tool>/Dockerfile`, which Dependabot bumps, and
  `scripts/hook-tool.sh` (or `scripts/vale.sh` and `scripts/lint-mechanics.sh`)
  reads it. A hook fails and says so when Docker is missing; there is no
  fallback to a tool on your `PATH` or a download. The Go image matches the
  Dockerfile's builder, and `bun run test:ci` fails when they differ. So does
  `scripts/check-image-pins.sh`, which fails when one image, or the bun in the
  workflows and `packageManager`, is pinned at two versions anywhere.
- **[bun](https://bun.sh) 1.5.x** for the tooling that isn't Go — commitlint,
  Biome, markdownlint, [Redocly](https://redocly.com/docs/cli), and the
  [lefthook](https://lefthook.dev) that runs the git hooks. There's a
  `package.json`, but the project isn't JavaScript; it exists only so those
  tools resolve and stay pinned. `cmd/hush-hush/web` is a **second, separate**
  bun project — the actual web UI frontend — with its own `package.json` and
  `bun install`; see [its own README](cmd/hush-hush/web/README.md).
  The Vale image carries the Google and proselint styles, so there is nothing
  to fetch or sync, and `.vale.ini` has no `Packages` line.

One command installs the linters and the git hooks:

```sh
bun install
```

An uninstalled hook silently does nothing, which is worse than not having
one, so the `prepare` script runs `lefthook install` for you. You find out
at the pipeline otherwise, not at the commit.

## Everyday commands

Every one of these is what a hook or CI runs — see `lefthook.yml` and
`.github/workflows/*.yml` for exactly which.

```sh
go build ./...
go vet ./...
go test ./...
go test -coverprofile=coverage.out -coverpkg=./... ./... && go tool cover -func=coverage.out
golangci-lint run
golangci-lint fmt          # the fixer; `run` stays the check

bun run format:check       # biome format, add --write to fix
bun run lint:md
bun run lint:api           # redocly lint, bare — no path argument
bun run lint:spectral      # OWASP's API security rules over api/openapi.yaml
bun run lint:prose         # vale
bun run lint:mechanics     # ltex-cli-plus
bun run test:ci            # the pipeline's own wiring (see "Which CI jobs run")
```

CI's `test` job runs the tests twice: once with `-race`, once for coverage.
They're apart on purpose. Atomic coverage counters look like synchronization to
the [race detector](https://go.dev/doc/articles/race_detector), so one run doing
both misses real races.

Biome formats Markdown, YAML and `scripts/*.ts`, taking its indentation from
`.editorconfig`. `pre-commit` rewrites a staged file, and `format:check` fails on
one.

The check that reads an uploaded value's age header
(`internal/api/ciphertext.go`) is fuzzed, since it parses whatever bytes a
client sends. Its seeds run with a plain `go test`. The fuzzing itself is a
longer pass to run when you change that code, not on every push:

```sh
go test ./internal/api -run='^$' -fuzz=FuzzValidateAgeCiphertext -fuzztime=60s
```

An input that breaks a property is written under
`internal/api/testdata/fuzz/`. Commit it: from then on every `go test` replays
it.

`cmd/hush-hush/web`'s own commands run from inside that directory, against
its own `bun install` — nothing above touches it, and it touches nothing
above:

```sh
cd cmd/hush-hush/web
bun install
bun run check      # svelte-check — types, unused exports, Svelte-aware lint
bun run generate:api # regenerate the API types and limits from api/openapi.yaml
bun run test       # vitest: node unit tests, and component tests in Chromium (bunx playwright install chromium, once)
bun run lint       # biome check
bun run build      # writes build/, which cmd/hush-hush/embed.go embeds
bun run test:e2e   # Playwright journeys + axe-core WCAG 2.1 AA scans, blocking
bun run lighthouse # Lighthouse performance/best-practices, warns only
```

`test:e2e` and `lighthouse` both need `bunx playwright install --with-deps
chromium` once, and a native Go toolchain on `PATH` — their own webServer
(`e2e/server.sh`) builds and runs the real `hush-hush` binary rather than
`vite preview`, which returns a 500 for every route. See
[`cmd/hush-hush/web/README.md`](cmd/hush-hush/web/README.md)'s own section
on each. CI's `e2e` job (required, blocks merge on an axe-core violation)
and `lighthouse` job (never required — a score below threshold warns, per
`rules/browser-compat.md`) both run these; neither is in `lefthook.yml`'s
`pre-push` — see that file's `web-check` comment for the timed decision.

Both use port 4173 for the server and 9222 for Lighthouse's browser by
default. Two runs on one machine, such as two sessions working side by side,
would share that server, so set `E2E_PORT` (and `E2E_DEBUG_PORT` for
Lighthouse) to give each its own. The WebAuthn origin follows the port.

A failed test keeps its trace and page snapshot in
`cmd/hush-hush/web/test-results`, and the server's output is printed with the
run. Open a trace with `bunx playwright show-trace <trace.zip>`; only the
journey's has DOM snapshots and network. A failed `e2e` job in CI uploads that
directory as the `e2e-failure-<attempt>` artifact, kept for seven days.

## Which CI jobs run

A pull request only runs the CI jobs whose files it touched. The first job in
`ci.yml`, `changes`, works out which kinds of file changed (Go, the web UI, the
API spec, prose, Docker and so on), and every other job skips itself unless one
of them did. A README fix runs the prose checks and the commit lint, not the Go
build. Editing `ci.yml` itself runs everything. The secret scan, the `semgrep`
scan, the PR title and commit lint, and the release are never filtered.

GitHub counts a skipped job as a passed one, so a filtered job doesn't hold up
a merge. That includes jobs skipped because `changes` failed. The `all-green`
job closes that hole: it's a required check on `main`, and it fails when any job
it waits for fails, or when `changes` doesn't succeed. Most of the jobs it waits
for are still listed as required checks of their own too.

When you add a job, list the files it covers in the filters under `changes`
and gate the job on that output. Otherwise it runs on every pull request.

`scripts/test-ci.ts` (`bun run test:ci`, run by CI's `ci-config` job and the
pre-push hook) tests that wiring. It has one case per path saying which jobs
should run, checks the pre-push hook runs the same ones, and checks the lists
that go stale quietly: the `needs:` lists, the `golang` image pins, the Go
version the audit and release jobs set up against the `Dockerfile`, and the
`pact-go` version CI and this file install against `go.mod`. When you add a job
or a filter, add a case for it. A job reads more than its name suggests, which
is how `.editorconfig` went unlisted for the prose job even though biome
reads it.

A Go image bump arrives from Dependabot as one pull request that changes the
root `Dockerfile` and `docker/golang/Dockerfile` together. It can't reach the
three `container: image:` lines in `.github/workflows/ci.yml` (the `test`,
`pact` and `build` jobs), because Dependabot reads Dockerfiles and not a
workflow's `container:` block. Until those lines carry the same tag and digest,
`ci-config` stays red, so a person copies them over by hand. Pushing that
commit to the bot's branch makes Dependabot stop updating it, which is fine
once the branch is otherwise done.

The pre-push hook filters the same way. Each job in `lefthook.yml`'s `pre-push`
section carries a `glob:` copied from the matching filter, with a comment
naming it, so pushing only a README runs the prose checks and no Go. Editing
`lefthook.yml` or `ci.yml` runs every job. When you change a filter in
`ci.yml`, change its list in `lefthook.yml` in the same commit.

Dependency advisories are checked twice, and neither blocks a pull request for
something it didn't do. The `advisories` job in `ci.yml` audits the pull request
and its base with `bun audit` and `govulncheck`, and fails only on an advisory
the pull request introduces; it runs when Go source or a manifest or lock file
(the root one, or the web app's in `cmd/hush-hush/web`) changes, because
`govulncheck` reports only what the code can reach.
`advisory-scan.yml` audits `main` every day, on a dependency push and by hand,
and keeps one open "Dependency advisories" issue that lists what it finds,
updates it when the list changes and closes it when the audit is clean. Don't
edit that issue; the job owns it. There is no `--ignore` anywhere: an advisory
with no patched release stays in the issue until one ships. To check by hand,
run `bun audit` (once at the root and once in `cmd/hush-hush/web`, which has its
own lock file) and `go run golang.org/x/vuln/cmd/govulncheck@v1.7.0 ./...`.

## Dead code

[`deadcode`](https://pkg.go.dev/golang.org/x/tools/cmd/deadcode) reports
functions no `main` can reach, including exported ones. Tests don't count as
callers. It's pinned as a tool in `go.mod` and is report-only: CI runs
`scripts/deadcode-report`, which prints what's new and passes either way. It
runs for `linux`, the only OS a release builds for.

```sh
./scripts/hook-tool.sh go sh scripts/deadcode-report        # what's new, report-only
./scripts/hook-tool.sh go sh scripts/test-deadcode-report   # the report's own cases
```

`.deadcode-allow` lists the findings to keep quiet about, one `<package>
<function>` per line. Rewrite it with `./scripts/hook-tool.sh go sh
scripts/deadcode-report --list`, redirected into the file.

In the web app (`cmd/hush-hush/web`), [Knip](https://knip.dev) runs twice.
`bun run knip` fails on an unused file, export or dependency, in the pre-push
hook and in CI. `bun run knip:production` leaves the tests out, so it also lists
code that only a test reaches. It runs in CI only and never fails on a finding.
Read a finding before you delete anything: an export a test imports may still be
used inside its own file. Findings that were there when the check arrived are in
`.knip-suppressions.json` and `.knip-suppressions.production.json`. Don't add to
them. In `knip.json`, a trailing `!` marks what counts as production.

## How it fits together

`internal/api` holds the handler, and `cmd/hush-hush/main.go` is the
composition root that wires it up and starts the server — per `go.md`'s "a
server keeps everything in `internal/` and its commands in `cmd/`", since
there's nothing here worth exporting. No finer `internal/domain`/
`internal/adapter` split on top of that: that shape earns its keep the day a
second resource needs it, not day one.

`cmd/hush-hush/web` is the web UI's own frontend source — a SvelteKit
project, built to `cmd/hush-hush/web/build/` and embedded into the binary
by `cmd/hush-hush/embed.go` at compile time (`go:embed` can only reach a
subdirectory of the file declaring it, which is why the frontend lives
under `cmd/hush-hush/` rather than a repo-root `web/`). That directory is
gitignored, not committed: `Dockerfile`'s frontend stage, goreleaser's
`before.hooks`, and CI's own `e2e` job all run `bun run build` fresh
before anything embeds it for real. Only `cmd/hush-hush/web/build/
index.html` stays tracked, as a placeholder — it's the one file that
keeps a bare `go build`/`go test ./...`, with no frontend build step
first, compiling at all (`go:embed all:web/build` needs at least one
matching file present), the same shape this repo had before the real
SvelteKit app was scaffolded.

## The contract

`api/openapi.yaml` describes the API and is handwritten, not generated from
the handlers — see the header comment for why. `redocly lint` checks the
document is valid OpenAPI; `internal/api/openapi_test.go` checks the
handlers still match it — a real HTTP round trip through the actual mux,
per documented operation, validated against the spec's own schema in both
directions. Part of the ordinary `go test ./...` run, no separate command.

The web app's API types (`src/lib/api-schema.d.ts`, from
[`openapi-typescript`](https://openapi-ts.dev)) and the limits it reads off the
spec (`src/lib/api-limits.ts`) are generated from `api/openapi.yaml` and
committed. Change the spec, then run `bun run generate:api` in
`cmd/hush-hush/web` and commit the result. The `web` CI job and the `pre-push`
hook run `bun run generate:api:check`, which fails on a stale file without
writing it. A spec change that breaks a call site then fails `bun run check`.

A token, passkey, preference or session operation also needs a `hush-hush
token` command, or `x-cli-excluded: "<reason>"` on it in the spec, next to
the MCP rule (`x-mcp-excluded`). `cmd/hush-hush/cli_parity_test.go` fails on
an operation with neither and names it. Say why a command is missing, since a
client may lack a capability on purpose.

An MCP tool takes its operation's fields too, not just its name:
`internal/api/mcp_field_parity_test.go` fails on a query parameter or body
field with no matching tool input. Add it, or list it in `mcpFieldExcluded`
with a reason. It doesn't read response fields. Those count too, so test them
yourself, as `mcp_list_test.go` does for `list`: a change isn't done until the
MCP tools match the API.

The SDKs are generated from `api/openapi.sdk.yaml`, which is `api/openapi.yaml`
without the operations marked `x-sdk-excluded: "<reason>"`, and without what
only those used. An operation no bearer token reaches (cookie-only, a sign-in
ceremony) or that streams needs that marker, or `x-sdk-included: "<reason>"`
saying why an SDK needs it. `internal/api/sdk_parity_test.go` fails on one with
neither. After a spec change run `go run ./internal/sdkspec/gen` and commit the
result; a test fails on a stale file. The dispatch to the SDK repos watches the
filtered file, so a browser-only change releases no SDK.

## Contract tests

`internal/api` carries the provider side of a [Pact](https://pact.io)
contract behind the `pact` build tag - a local pact file, no broker, per
[`design.md`](openspec/changes/secrets-object-store/design.md)'s decision.
The consumer side (`internal/client`) moved to
[`hush-hush-cli`](https://github.com/alrayyes/hush-hush-cli) along with the
rest of the client when it split into its own repo; that repo verified it
doesn't reproduce this suite (a handwritten fake instead, see its own
`design.md`). `pacts/*.json` stays committed here as a frozen snapshot -
nothing regenerates it going forward, so treat a real change to what the
server accepts or returns as a reason to check whether it still holds, not
assume it does.

Pact's Go binding statically links a native library into the test binary
at link time, so it isn't part of the ordinary `go test ./...` run:

```sh
go install github.com/pact-foundation/pact-go/v2@v2.9.2
sudo "$(go env GOPATH)"/bin/pact-go install   # writes to /usr/local/lib
export PACT_DO_NOT_TRACK=true                 # opts out of Pact's own telemetry

go test -tags=pact ./internal/api/... -run TestPactProviderVerification -v
```

## Container integration test

`integration/` boots the actual built Docker image with
[testcontainers-go](https://golang.testcontainers.org) and proves it serves
real requests - the layer none of `internal/api`'s or `internal/store`'s
tests reach, since they run the server's Go code directly rather than the
packaged distroless artifact someone actually pulls and runs. Behind the
`integration` build tag (needs a Docker daemon, not part of the ordinary
`go test ./...` run):

```sh
go test -tags=integration ./integration/... -v
```

## Docker images

Two Dockerfiles, deliberately not one:

- **`Dockerfile`** compiles from source - what `docker build .`, the
  preceding container integration test, and `compose.build.yaml` (the
  override that makes `docker compose up --build` build locally) all use.
  Its first stage builds the frontend (`cmd/hush-hush/web`) before the Go
  stage's `go:embed` ever reads it, so the built image
  always ships a fresh frontend regardless of what's committed. hadolint
  lints it same as any other.
- **`Dockerfile.release`** only `COPY`s an already-cross-compiled binary -
  goreleaser's own `dockers:` block uses it exclusively, never built by
  hand. It exists because a Dockerfile that ran `go build` for a
  multi-arch image pays for it on every non-native architecture: that
  `RUN` step runs under QEMU emulation, 5-20x slower than the native
  cross-compile goreleaser's `builds:` step already did. Real tradeoff,
  not a free win: the released image no longer reproduces byte-for-byte
  from a bare `docker build .` the way building from source in one
  Dockerfile would - worth it for the speed on a repo shipping multi-arch
  images on every release. hadolint lints this one too.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org/):
`type(scope): description`, types `feat`/`fix`/`docs`/`style`/`refactor`/
`perf`/`test`/`build`/`ci`/`chore`/`revert`. Subject under 50 characters,
lowercase, no trailing full stop. commitlint enforces the shape at
commit-msg and again in CI; the length and case rules are tighter than
what it checks, so hold to them anyway. CI checks only the subject of
Dependabot's commits, whose body lines it can't be told to wrap
(`scripts/lint-commits.sh`).

`feat:`, `fix:` and `perf:` cut a release, so the commit hook, CI and the pull
request title check refuse them on a change that ships nothing. Use `docs:`,
`test:`, `ci:`, `build:` or `chore:` there. The paths that count as shipped are
in `scripts/check-release-type.sh`. Dependabot is exempt.

## Branching, review, and release

Every change goes through a pull request — nothing is pushed straight to
`main`. GitHub's branch protection is free on a public repo like this one;
turn it on under Settings → Branches rather than relying on discipline alone.

The pull request **title** has to be a valid Conventional Commit too —
`pr-title.yml` checks it. commitlint only ever reads commit objects, and a
squash merge defaults its commit message to the pull request title, so this
is the only check standing between a badly titled pull request and a bad
message on `main`.
Dependabot's own titles ("bump `<module path>` from X to Y in the `<group>`
group") get the same rules minus the 100-character cap, because a long module
path pushes them over it and nobody can shorten a title the bot writes.

Once a pull request's checks are green, squash-merge it and delete the
branch. [release-please](https://github.com/googleapis/release-please)
reads the Conventional Commits on `main` and keeps a release pull request
open carrying the next version and changelog entry — merging that pull
request tags the release. [goreleaser](https://goreleaser.com) then builds
the binaries onto the release release-please just cut. Nobody picks a
version by hand.

A release means shipped behaviour changed, so a commit that only touches docs,
tests or CI shouldn't cut one, even if it's typed `fix:`. What ships is `cmd/`
(the web UI included), `internal/`, `go.mod`, `go.sum`, `api/`, `Dockerfile*`
and `.goreleaser.yml`. Two things keep the rest out. The release-please config
lists directories that never count: `docs`, `scripts`, `openspec`, `styles`,
`.github`, `docker` (the tool image pins), `.claude`, `integration`, `pacts`
and `cmd/hush-hush/web/e2e`. It only takes directory prefixes, so it can't
name a root file like `lefthook.yml` or `README.md`, and a commit that mixes
an excluded directory with real code still counts. For those, and for tests
that sit beside the code they test (`*_test.go`, `*.spec.ts`), the commit type
is the lever: type it `docs:`, `test:`, `ci:`, `build:` or `chore:`, and
reserve `feat:`, `fix:` and `perf:` for a change to a path that ships.
