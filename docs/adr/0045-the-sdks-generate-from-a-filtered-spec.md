# 45. The SDKs generate from a filtered spec

## Status

Accepted. Extends the exclusion markers of
[ADR 19](0019-mcp-endpoint.md).

## Context

Each SDK repo generates its client from `api/openapi.yaml`, and every merge that
touched that file dispatched a regeneration. Most of the file is not for SDK
callers. Fourteen operations take a browser session cookie and refuse a
personal API token, nine are login, recovery and passkey ceremonies, and `mcp` streams
`text/event-stream`. A change to the settings page's API still opened a pull
request, and eventually a release, in four SDK repos, and the generated clients
carried methods nobody could call.

## Decision

- An operation carries `x-sdk-excluded: "<reason>"` when no SDK caller can use
  it. `x-sdk-included: "<reason>"` says why an operation that looks like one of
  those stays.
- `go run ./internal/sdkspec/gen` writes `api/openapi.sdk.yaml`: the spec
  without the marked operations, then without the schemas, parameters,
  responses, headers, security schemes and tags only they used. It is
  committed, because the SDK repos read it through their submodule.
- `notify-sdks.yml` watches the filtered file, so a browser-only change
  dispatches nothing. A release still dispatches, and each SDK's own "did the
  spec move" check does the diff.
- Two Go tests hold it. `internal/api/sdk_parity_test.go` fails on an operation
  no bearer token reaches, or that streams, with neither marker, and on an
  excluded operation a bearer token does reach. `internal/sdkspec` fails when
  the committed file differs from a fresh build.
- The two probes, `health` and `ready`, are excluded: they are for whatever
  supervises the process.

## Consequences

- The first release after the SDKs switch removes methods, so each SDK takes
  one major bump and says so in its changelog.
- A new operation a bearer token can't reach fails the build until someone
  decides, in the spec, whether an SDK needs it. That is the point, and it is
  the same friction as the MCP and CLI rules.
- Two files describe the API. `api/openapi.yaml` stays the contract and the
  docs source. The filtered one is derived and never edited by hand.
- The filtered file carries `info.version`, so release-please bumps it with the
  source spec (both are `extra-files`) and every release changes it. That is
  fine: a release dispatches the SDKs anyway.
