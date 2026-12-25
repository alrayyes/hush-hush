# Hush Hush

[![CI](https://github.com/alrayyes/hush-hush/actions/workflows/ci.yml/badge.svg)](https://github.com/alrayyes/hush-hush/actions)
[![Codecov](https://codecov.io/gh/alrayyes/hush-hush/graph/badge.svg)](https://codecov.io/gh/alrayyes/hush-hush)
[![release](https://img.shields.io/github/v/release/alrayyes/hush-hush?sort=semver)](https://github.com/alrayyes/hush-hush/releases)
[![Go Reference](https://pkg.go.dev/badge/github.com/alrayyes/hush-hush.svg)](https://pkg.go.dev/github.com/alrayyes/hush-hush)
[![licence](https://img.shields.io/badge/licence-GPL--3.0-blue)](LICENSE)

A lightweight, standalone secrets object store: a writer needs a write token
and the consumers' public keys to seal a value, and a consumer needs a read
token and its own private key. Public-key encryption
([age](https://github.com/FiloSottile/age)) end to end - the server stores
and serves sealed ciphertext and never computes or returns plaintext.

The current shape of the service, and the reasoning behind its real
architectural decisions (encryption model, read-path and write-path auth,
storage backend, and more), is in [`ARCHITECTURE.md`](ARCHITECTURE.md) and
[`docs/adr/`](docs/adr/).

## Requirements

- **Go 1.27 or newer** to build from source, or **Docker** to run the
  published image instead - see [Docker](#docker) below.
- **bun 1.5.x**, only to build from source - the embedded web UI's own
  frontend toolchain, documented in
  [`cmd/hush-hush/web`'s own README](cmd/hush-hush/web/README.md).
  Docker builds it for you; a published image needs nothing extra.
- No external services. Storage is a local SQLite database.

## Installation

The server (`hush-hush`) is container-only - see [Docker](#docker) below.
There's no other install path for it: nothing here ships a `.deb`, `.rpm`,
or AUR package for the server itself.

For the client, see
[`hush-hush-cli`](https://github.com/alrayyes/hush-hush-cli#installation) -
AUR, `.deb`, `.rpm`, Nix, and from source.

## Usage

### Start the server

```sh
./hush-hush
```

Listens on `:8080` by default, storing objects in `./hush-hush.db`. See
[Configuration](#configuration) below for the rest of the server's
environment variables.

```sh
curl localhost:8080/healthz
```

Every create, update, and delete call needs a bearer token - issue one by
running the same binary again, directly against that database file:

```sh
./hush-hush token issue --description "homelab/example-app deploy"
# id:    a1b2c3d4e5f6a7b8
# token: 9f8e7d6c...
#
# The token is shown once - store it now, it can't be recovered later.
```

Any number of tokens can be valid at once, each with its own description
and expiry (`--ttl`, default 90 days, at most 365) - `hush-hush token list`
shows what's issued, `hush-hush token revoke <id>` invalidates one without
touching the others, and `hush-hush token rotate <id> --ttl <duration>`
replaces a token's secret and expiry in place, keeping its id and
description - the old secret stops working immediately, and the new one is
shown once, the same as `token issue`.

`hush-hush token extend <id> --ttl <duration>` moves a bearer token's expiry to
that long from now, keeping its secret, and prints the new `expires_at`. It
stops at the 365-day limit below and names the limit if you ask for more.
Consumer tokens are extended from the web UI only.

`hush-hush token purge <id>` deletes a revoked or expired bearer token for
good and refuses one that is still live. Consumer tokens are purged from the
web UI only.

Over HTTP the owner can also extend a token's expiry in a session, keeping its
secret, up to 365 days after that secret was issued (`extendable_until` on the
token); rotating restarts the count. The same limit holds over HTTP, where a
`ttl_seconds` over 365 days is a 422 and an omitted one gets the 90-day
default; a token issued before the limit existed keeps working until it
expires. Issuing a token has no HTTP endpoint: minting the credential that
authenticates the write path can't itself need a token to call over the
network, so `token issue` is direct store access instead, same as the
server's own `DB_PATH`. Listing, revoking, and rotating a
token, by contrast, are also available over HTTP once a session is logged
in - the web UI's settings page uses these.

### Use the client

Injecting, fetching, rotating, and deleting a secret - `inject`, `get`,
`update`, `delete` - is [`hush-hush-cli`](https://github.com/alrayyes/hush-hush-cli)'s
job, a separate repo with its own install path. See its own README for the
full usage guide, including the age keypair a consumer needs to receive a
secret.

[`api/openapi.yaml`](api/openapi.yaml) is the full contract, browsable at
<https://alrayyes.github.io/hush-hush/docs/api/>, including the audit-log
query endpoint. The latest green run's test, coverage
and Lighthouse reports, for both the Go server and the web UI, are at
<https://apis.ryankes.eu/hush-hush/reports/>. Query the audit log directly:

```sh
curl -H "Authorization: Bearer $HUSH_HUSH_TOKEN" \
  "localhost:8080/audit-log?object_id=mattermost_deploy_webhook"
```

### MCP

`POST /mcp` serves the [MCP](https://modelcontextprotocol.io) Streamable
HTTP transport, for an agent doing infrastructure or deploy work that needs to
read or write a secret as one step in a larger task. It exposes the same
operations as [`hush-hush-cli`](https://github.com/alrayyes/hush-hush-cli) -
`inject`, `get`, `update`, `delete`, `list` - as MCP tools, plus:

- `edit`, which changes a secret's description, tags or slug without its value.
- `used_by`, which lists a secret's consumers.
- `list_consumers`, `add_consumer`, `update_consumer` and `delete_consumer`,
  for the consumer directory.
- `audit_log`, which queries the audit log, and `audit_log_filter_options`,
  which lists the values to filter it by.
- `owner_identity`, which returns the owner's public key, to add as a sealing
  recipient when keeping a copy the owner can read.
- `create_consumer_token`, `list_consumer_tokens`, `rotate_consumer_token`,
  `revoke_consumer_token` and `purge_consumer_token`, for the read tokens a
  consumer fetches its secrets with.

`list` returns the same metadata as `GET /objects`, and narrows by several tags
the same way. `audit_log` says how many entries match. Where a name has several
variants, `get`, `update`, `edit`, `delete` and `used_by` take either `id` or
`consumer` to say which one.

Point an MCP client at it with the same bearer token a write call needs:

```json
{
  "mcpServers": {
    "hush-hush": {
      "url": "http://localhost:8080/mcp",
      "headers": { "Authorization": "Bearer 9f8e7d6c..." }
    }
  }
}
```

Every tool call needs that token, including `get` and `list` - stricter
than their plain HTTP equivalents, since one authenticated MCP session is
meant to do every operation rather than each tool being gated on its
own ([`docs/adr/0019-mcp-endpoint.md`](docs/adr/0019-mcp-endpoint.md)).
`value` is base64-encoded sealed (age) ciphertext on both sides of a tool
call, the same wire convention `api/openapi.yaml` already uses - this
server never decrypts it, though it does read the age header and refuses a
value that isn't a well-formed age file ([`docs/adr/0028-server-reads-the-age-header-and-nothing-more.md`](docs/adr/0028-server-reads-the-age-header-and-nothing-more.md)).
[`api/openapi.yaml`](api/openapi.yaml)
documents the route's existence and auth requirement; the actual per-tool
schemas come from a running server's own `tools/list` call, not the spec.

### Web UI

#### Login

Sign in with a passkey, or register the first one.

#### Secrets

Every secret, who last touched it and when. On a wider screen, where the list
is a table, select a column header to sort by it, and again to reverse the
order. Below 1024px the list is cards with no headers, in the order its address
asks for.
Press a row to open the secret, or use Edit and Copy sealed on the row itself.

#### Secret detail

One secret's description, tags, consumers and dates, the CLI command to fetch
it and its recent activity. Copy its name, copy the sealed value or edit it
from the header. Delete is its own section at the bottom. Opening the page
doesn't read the sealed value; Copy sealed value does, and that read is logged.

#### Consumers

The age public keys that can read secrets. Register or replace a
consumer's key here. On a wider screen, select the Consumer, Secrets or Tokens
column header to sort by it, and again to reverse the order. A consumer's
name opens the secrets it uses, with a link back to the list as you left it.

#### Audit log

Every create, read, update and delete of a secret, and every token issued,
rotated, extended, revoked or purged, filterable and exportable. Each action
is a coloured pill with a plain label, and the Object, Actor and Caller
filters suggest the values the log holds while still taking free text. A
token's row names the token by its id, never its secret. On a wider screen,
select a column header to sort the whole log by it, and again to reverse the
order. Select Timestamp to go back to time order. An export holds the page you
are looking at. Its `ip` field, which the page
doesn't show, is the address of whatever connected to the server, so behind a
proxy it is the proxy's, not the caller's.

#### Settings

Passkeys, bearer tokens, and consumer tokens, each on its own tab. A token with
30 days or less left is marked "Expires in N days", and its tab counts how many
are. On a wider screen, select a column header to sort a list by it, and again
to reverse the order.

#### Help

Select "?" beside a page's heading to open help for that page in a side
panel, or "Learn more" beside a term such as "sealed value". "All topics"
lists every article, and the search box (press "/") searches them. The
articles ship inside the app, so searching sends nothing to the server.

Set `PUBLIC_URL` (the URL you'll actually reach the server at - for example
`https://hush-hush.example.com`, or `http://localhost:8080` for local use) and
the binary serves a browser UI at `/` on top of the same API - a
passkey-authenticated login, a secrets-overview page
(list/view/create/edit/delete, each showing who last updated it, and when),
settings for managing passkeys and bearer tokens, and the audit log page. Leave
`PUBLIC_URL` unset and every `/auth/*` ceremony endpoint answers with a
configuration error instead of the server refusing to start - the API (and the
CLI/SDKs that call it) work exactly the same either way.

Hush-Hush is an internal tool, not a public site. Every response carries
`X-Robots-Tag: noindex, nofollow` so search engines leave it out of their
results, and `robots.txt` allows crawling so they can read that header.
Access is gated by the passkey login and bearer tokens described above.

The server sets the caching and compression headers itself, so it needs
no reverse proxy for them. Content-hashed files under `/_app/immutable/`
get `Cache-Control: public, max-age=31536000, immutable`, every other
file and the HTML pages get `no-cache`, and text responses are compressed
for clients that accept `gzip`.

The first successful passkey registration creates the single account
this service has today - there's no sign-up flow or invitation to send,
and no separate default credential to rotate away from. That same
registration generates your escrowed writer identity and shows its
break-glass recovery phrase exactly once - write it down before
continuing, since the server never stores a copy. The phrase unlocks
that identity if every passkey you register is ever lost. To use it, open
Sign in, then "Can't sign in?", then "Use your recovery phrase". It asks for
the twelve words, makes a new passkey and shows a replacement phrase. Only
the last button changes anything: your old passkeys and old phrase stop
working then, and Settings shows the date the phrase was used. The words
never leave the browser. The steps have 30 minutes. If you have lost both the
passkey and the phrase, see "Starting over without a passkey" below.

```sh
PUBLIC_URL=http://localhost:8080 ./hush-hush
```

Then open `http://localhost:8080` in a browser and register a passkey.
`cmd/hush-hush/web` holds the frontend source, a SvelteKit project
built into the binary at compile time - see
[its own README](cmd/hush-hush/web/README.md) for how to work on it.

The server sends the UI a strict Content-Security-Policy: only this origin's
scripts run, plus the build's own inline ones, so a script injected into the
page can't read a secret before it's sealed
([ADR 32](docs/adr/0032-content-security-policy-for-the-web-ui.md)). A reverse
proxy in front must pass the header through, not replace it.

### Starting over without a passkey

The escrowed identity is written once. If every passkey has been deleted from
the database by hand, the web app can't register a new first one, because it
brings a new identity and the server keeps the old one. The API still accepts
an anonymous registration that sends no identity, as on a fresh server.

Clearing the old identity gives it up, along with the recovery phrase that
opened it. Do this only when no passkey is left:

```sh
sqlite3 hush-hush.db 'UPDATE users SET public_key = NULL, recovery_wrapped_identity = NULL'
```

### Configuration

The server (`hush-hush`) takes its settings from the environment alone -
it's a deployed service with no interactive user to persist a preference
for, so it has no `init` command and no config file:

| Variable         | Default        | Meaning                                                                                                                      |
| ---------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `ADDR`           | `:8080`        | Listen address.                                                                                                              |
| `DB_PATH`        | `hush-hush.db` | SQLite database file.                                                                                                        |
| `PUBLIC_URL`     | unset          | Enables the web UI - see [Web UI](#web-ui) below.                                                                            |
| `INSTANCE_LABEL` | unset          | A label for this instance (at most 40 characters), shown in the web UI's top bar. Public: `GET /healthz` is unauthenticated. |

`hush-hush token issue`/`list`/`revoke` read the same `DB_PATH`, so they
have to be run against the file (or, in a container, inside the container)
the server they're managing tokens for is actually using.

The server writes JSON logs to stdout, one `request` line per request with
`method`, `path`, `status`, `duration_ms` and `remote`. The level follows the
response: 5xx is `ERROR`, 4xx is `WARN`, anything else `INFO`, and a healthy
`/healthz` or `/readyz` probe is `DEBUG`, so a poller doesn't fill the log. A
line never carries the query string, a header, a cookie or a body.

A sealed value is at most 1 MiB and no request body is read past 1.5 MiB; over
either the server answers 413. A slug, name or description over its limit is a
422 that names the field
([ADR 31](docs/adr/0031-request-body-and-value-size-limits.md)).

One name can hold a different value per consumer: create the name again with a
different `used_by`, and each consumer's token reads the value made for it. A
consumer is in at most one such variant of a name, and every object has a UUID
`id`; a write token that reads, changes or deletes a name with several variants
passes `?id=` to say which
([ADR 33](docs/adr/0033-one-name-many-variants.md)).

`GET /objects`, `/tokens`, `/consumer-tokens` and `/credentials` return one page,
50 rows unless you pass `limit` (1 to 500), from `offset`. `X-Total-Count`
carries the total, so read the rest by asking for the next `offset`
([ADR 34](docs/adr/0034-lists-are-one-page-by-default.md)).

The server doesn't rate limit. Run it behind a reverse proxy and limit
`/auth/*` and the routes that check a token there
([ADR 30](docs/adr/0030-rate-limiting-is-the-reverse-proxys-job.md)). Exposed
directly, it has no limit.

See [`hush-hush-cli`'s own README](https://github.com/alrayyes/hush-hush-cli#configuration)
for the client's configuration - a different shape, since it's run
interactively by a person rather than deployed as a service.

### Docker

Every tagged release publishes a multi-arch (`linux/amd64`, `linux/arm64`)
image to GitHub Container Registry. Add `-e PUBLIC_URL=http://localhost:8080`
(or wherever the container is actually reachable) to any command below to
enable the [web UI](#web-ui) - left out of these examples since they're
about the API/token flow, not the browser one:

```sh
docker pull ghcr.io/alrayyes/hush-hush:latest
docker run --rm -d --name hush-hush -p 8080:8080 \
  -v hush-hush-data:/data -e DB_PATH=/data/hush-hush.db \
  --cap-drop=ALL --security-opt=no-new-privileges --read-only \
  --memory=64m --cpus=0.5 \
  ghcr.io/alrayyes/hush-hush:latest
curl localhost:8080/healthz
docker exec hush-hush /hush-hush token issue --description "trying it out"
```

The image's own health check asks `GET /readyz`, which fails when the
database can't serve a request, so `docker ps` shows the container as
`unhealthy` instead of up. `/healthz` only says the process is running. On
`docker stop` the server answers 503 on `/readyz` first and keeps serving for
3 seconds before it stops accepting connections, then lets in-flight requests
finish, so a load balancer in front has time to take it out of rotation. That
fits inside the default 10-second grace period `docker stop` allows.

The image is `distroless/static-debian12` - there's no shell in it, so
`docker exec -ti <container> sh` has nothing to run. `docker exec` only
works by naming the binary itself, at `/hush-hush` in the container, the
way the preceding commands do - not `./out/hush-hush`, which is where the
[Dockerfile](Dockerfile)'s discarded build stage puts it and which doesn't
exist in the image that actually ships.

Pin an exact version (`ghcr.io/alrayyes/hush-hush:0.7.0`) rather than
`latest` for anything other than trying it out. `--read-only` needs a
volume mounted at wherever `DB_PATH` points - the default `hush-hush.db`
has nowhere to write on a read-only file system, and so does a token
issued against `:memory:`, which `docker exec`'s own separate process
could never actually reach. The image's `/data` already comes owned by
its non-root user, so a freshly created named volume mounted there, the
same way the preceding command does, needs no separate chown step.

From the first release after 3.42.1, every tarball, `checksums.txt` and image
carries a build provenance attestation, which ties it to this repository's
release workflow. Check one with
[`gh attestation verify`](https://cli.github.com/manual/gh_attestation_verify):

```sh
gh attestation verify oci://ghcr.io/alrayyes/hush-hush:latest -R alrayyes/hush-hush
gh attestation verify hush-hush_<version>_linux_amd64.tar.gz -R alrayyes/hush-hush
```

The [Dockerfile](Dockerfile) builds a static binary into the same
distroless, non-root image the published one runs - build it yourself:

```sh
docker build -t hush-hush .
docker run --rm -d --name hush-hush -p 8080:8080 \
  -v hush-hush-data:/data -e DB_PATH=/data/hush-hush.db \
  --cap-drop=ALL --security-opt=no-new-privileges --read-only \
  --memory=64m --cpus=0.5 \
  hush-hush
curl localhost:8080/healthz
docker exec hush-hush /hush-hush token issue --description "trying it out"
```

[`compose.yaml`](compose.yaml) wraps the same flags, including the volume:

```sh
docker compose up   # pulls the published image, pinned by tag and digest
docker compose -f compose.yaml -f compose.build.yaml up --build   # or builds the local Dockerfile
docker compose exec hush-hush /hush-hush token issue --description "trying it out"
```

## SDKs

The SDKs are generated from [`api/openapi.sdk.yaml`](api/openapi.sdk.yaml): the
API as a program sees it, without the browser sign-in, passkey and settings
operations, the MCP stream and the health probes.

- [hush-hush-go](https://github.com/alrayyes/hush-hush-go) - a typed Go
  client, for programs that want the API without hand-rolling HTTP calls.
- [hush-hush-python](https://github.com/alrayyes/hush-hush-python) - the
  same, generated for Python.
- [hush-hush-node](https://github.com/alrayyes/hush-hush-node) - the same,
  generated for Node.js/TypeScript.
- [hush-hush-php](https://github.com/alrayyes/hush-hush-php) - the same,
  generated for PHP.

## Go patch releases

A daily job opens a pull request when a Go patch release ships, moving
`go.mod` and the Go image pins. A new minor is moved by hand. The job needs the
`RELEASE_TOKEN` secret.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the toolchain, the hooks, and how
a change gets reviewed and released.

## Licence

[GPL-3.0](LICENSE).
