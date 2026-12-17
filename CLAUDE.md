# hush-hush

Built from `~/.config/claude/CLAUDE.md` and `~/.config/claude/rules/*.md` —
read those for the "why" behind everything below. This file only says
what's specific to this repo.

## What this is

A standalone secrets object store: public-key (age) writes, consumers
decrypt locally, the server never sees plaintext. The durable record of
why it's built this way - encryption model, read-path and write-path auth,
storage backend, and more - is `ARCHITECTURE.md` and `docs/adr/`, per
`rules/architecture-docs.md` (`alrayyes/hush-hush#210`). An in-flight
OpenSpec change's own `design.md` (`openspec/changes/*/design.md`) is that
change's working paper, not this - it's where a decision gets proposed and
argued before landing in an ADR, and it's archived once the change ships.

Bootstrapped from `alrayyes/scaffold-go-api`, then ported from that
scaffold's self-hosted-forge form to GitHub-primary tooling (release-please
instead of semantic-release, Dependabot instead of Renovate,
`.github/workflows/` instead of a self-hosted forge's workflow directory).

## Commands

```sh
go build ./... && go vet ./... && go test ./...
golangci-lint run                  # golangci-lint fmt is the fixer
bun run format:check               # bun run lint:md, lint:api, lint:prose, lint:mechanics too
```

Full list and what each one does: [CONTRIBUTING.md](CONTRIBUTING.md).

## Test tiers

- **Go unit and handler tests**: `go test ./...`, which also replays the fuzz
  seeds.
- **Container integration**: `go test -tags=integration ./integration/... -v`.
- **Pact provider verification**:
  `go test -tags=pact ./internal/api/... -run TestPactProviderVerification -v`.
- **Web unit and component tests** (`vitest`), in `cmd/hush-hush/web`:
  `bun run test`.
- **Web journeys** (Playwright with axe-core), in `cmd/hush-hush/web`:
  `bun run test:e2e`.

[CONTRIBUTING.md](CONTRIBUTING.md) says what each needs.

## Definition of done

The usual one, plus MCP: work that changes what the API can do isn't done until
the MCP tools do it too, in the same pull request. That covers a new operation,
and a new parameter, body field or response field on an existing one. Write it
into a ticket's definition of done.

## Gotchas

- **Branch protection on `main`** requires a pull request before merging
  (`enforce_admins: false`, so the repo owner can still bypass in a genuine
  emergency - that's not licence to make bypassing routine).
- **`internal/api` holds the handler, `cmd/hush-hush` starts it.** Per
  `go.md`'s "a server keeps everything in `internal/` and its commands in
  `cmd/`" — there's nothing here worth exporting, since the API this
  service offers is its endpoints, not its Go packages.
- **Hook tools run from pinned images**, through `scripts/hook-tool.sh`
  (golangci-lint, Go, hadolint, gitleaks, goreleaser), `scripts/vale.sh` and
  `scripts/lint-mechanics.sh`. Each image is one `FROM` line in
  `docker/<tool>/Dockerfile`; CI runs the same wrappers. They need Docker and
  fall back to nothing, so don't install, download or `go install` a tool. Vale's
  styles ship in its image.
- **`LICENSE` is GPL-3.0**, decided when this repo was created from the
  scaffold (the scaffold itself ships unlicensed on purpose - that's a
  decision each stamped project makes for itself).
- **GitHub's "Allow GitHub Actions to create and approve pull requests"
  setting is on** (`can_approve_pull_request_reviews: true` via the Actions
  permissions API) - release-please can't open its release PR without it,
  and it's off by default on a new repo.
- **A new API operation needs an MCP tool in the same pull request, or the
  spec's `x-mcp-excluded: "<reason>"` on it in `api/openapi.yaml`.**
  `internal/api/mcp_parity_test.go` reads every operation ID from the spec and
  fails on one with neither (`rules/mcp.md`). Add the tool, then map the
  operation to it in `mcpOperationTool`. `mcp_field_parity_test.go` also fails
  on a query parameter or body field its tool doesn't take: add it, or list it
  in `mcpFieldExcluded` with a reason. The extension covers the `/mcp`
  endpoint only: WebMCP tools run as the signed-in session, so they keep their
  own list.
- **A new token, passkey, preference or session operation needs a
  `hush-hush token` command in the same pull request, or the spec's
  `x-cli-excluded: "<reason>"` on it.** `cmd/hush-hush/cli_parity_test.go`
  reads the spec and fails on one with neither, naming it. Add the command,
  then map the operation in `cliTokenCommand`. Objects, consumers, the audit
  log, health and `/mcp` aren't checked: the object client is
  `hush-hush-cli`.
- **Dependabot raises the dependency pull requests here**, not Renovate -
  GitHub-primary repos use GitHub-native Dependabot
  (`.github/dependabot.yml`); Renovate is the answer on a Forgejo instance
  instead.
- **`docs/api/index.html`** renders `api/openapi.yaml` with Scalar
  (`@scalar/api-reference`) - Redocly lints the spec, Scalar just reads it.
  `ci.yml`'s `pages` job deploys it to GitHub Pages on every push to `main`,
  gated on `test` passing, at <https://alrayyes.github.io/hush-hush/docs/api/>.
  A deploy replaces the whole site, so the same job also publishes the Go test
  and coverage reports under `/reports/` (`test`, `web`, `e2e` and `lighthouse`
  run on every push to `main` to build them), including the web unit and
  end-to-end JUnit files, the web coverage under `coverage/web/` and one
  Lighthouse `<page>.report.html` and `.json` pair per audited page.
  `scripts/build-reports.sh` assembles all of it and writes an index page
  (`index.html`) in each report directory, since GitHub Pages can't list one
  and the catalogue reads them. `scripts/test-build-reports.sh` checks that
  every link on them resolves, and runs under `bun run test:ci`.
