# Architecture

A lightweight, standalone secrets object store: public-key ([age](https://github.com/FiloSottile/age))
encryption end to end, so the server stores and serves sealed ciphertext and
never computes or returns plaintext. A single Go binary embeds its own web
UI, and everything - CLI, CI, and the browser - talks to the same API.

- **Storage**: SQLite (`modernc.org/sqlite`), one process, one writer.
- **Identity**: every account is a real `users` row (one exists today;
  the schema and security model already account for more than one). Each
  user holds a single escrowed writer identity - an age keypair generated
  client-side once - wrapped separately under each of their
  PRF-capable WebAuthn passkeys, so losing one passkey never strands it
  while another remains, plus a break-glass recovery phrase for when none
  do. The server only ever stores wrapped copies of the private key and
  the identity's public key, never the private key in the clear.
- **Write path**: a bearer token, or a web-UI session, both audit logged.
  The web UI seals a secret's value client-side - age-encrypted in the
  browser to its recorded consumers' registered public keys, before the
  request ever leaves it - rather than accepting plaintext or requiring
  the writer to seal it by hand outside the browser first; a bearer-token
  write still sends ciphertext already sealed by whatever produced it,
  since the API itself never seals or unseals anything either way. A
  secret's owner is recorded as accountability metadata, not an implicit
  decrypt recipient - including the owner's own key as a recipient is an
  explicit, per-secret, opt-in choice.
  The API does read an uploaded value's age header: a value that isn't a
  well-formed age file, or whose header names no recipient, is refused with
  a 422. It still never decrypts anything
  ([ADR 28](docs/adr/0028-server-reads-the-age-header-and-nothing-more.md)).
  The owner's key is X25519, not post-quantum, so it can't share a value with
  a hybrid recipient on age 1.4.0
  ([ADR 46](docs/adr/0046-the-owner-key-stays-x25519.md)).
- **Read path**: a write bearer token, a web-UI session, or a consumer
  read token scoped to that object's recorded consumers - confidentiality
  still comes from who holds a matching age private key, not from this
  check, but a credential is now required to even request the
  ciphertext, or to ask which consumers use an object
  ([ADR 41](docs/adr/0041-used-by-takes-a-credential.md)).
- **Tokens**: a write bearer token and a consumer read token each carry a
  lifetime, 90 days unless the request says otherwise and at most 365,
  enforced by the API and stated in the spec
  ([ADR 29](docs/adr/0029-token-lifetime-default-and-maximum.md)). A token is
  extended up to a year after its secret was issued
  ([ADR 43](docs/adr/0043-a-token-can-be-extended-up-to-a-limit.md)), rotated
  in place, revoked and, once dead, purged
  ([ADR 23](docs/adr/0023-token-rotation-in-place.md),
  [ADR 17](docs/adr/0017-token-revocation-soft-delete.md),
  [ADR 25](docs/adr/0025-token-purge-hard-delete-for-dead-tokens.md)), and a
  write token can mint consumer read tokens
  ([ADR 26](docs/adr/0026-write-token-mints-consumer-tokens.md)).
- **Tags**: an object carries free-form labels for grouping and filtering,
  stored beside its consumer list, not inside the sealed value
  ([ADR 27](docs/adr/0027-object-tags.md)).
- **Addressing**: an object has a UUID `id`, and callers ask for it by its
  `slug`, a name that is not unique. Objects that share a name are variants,
  each with its own value and consumers, and a consumer is in at most one of
  them (the schema enforces it, and `Open` refuses a database that breaks
  it), so `consumer_a` and `consumer_d` can ask for `release_token` and get
  different values. A consumer token resolves to its variant itself; a write
  token or session names one with `?id=`
  ([ADR 33](docs/adr/0033-one-name-many-variants.md)). `PATCH` edits a
  secret's description, tags and slug without re-sealing it, and a rename moves
  every variant of the name
  ([ADR 35](docs/adr/0035-patch-edits-an-objects-metadata.md)). A variant is
  picked with `?id=` or `?consumer=`
  ([ADR 37](docs/adr/0037-a-variant-can-be-picked-by-its-consumer.md)).
- **Web UI**: SvelteKit, built static and embedded into the Go binary with
  `go:embed`; passkey (WebAuthn) authentication. A path that isn't a page or a
  build file answers 404 with the app
  ([ADR 36](docs/adr/0036-the-server-answers-404-for-a-path-that-is-not-a-page.md)).
  It can be installed as an app, and its service worker caches the app shell
  and never an API response
  ([ADR 38](docs/adr/0038-the-web-ui-is-installable-and-caches-only-its-shell.md)).
- **Operations**: one structured JSON log line per request, never carrying a
  query string, a header, a cookie or a body. `/readyz` bounds its database
  check and caches the answer for a few seconds, and goes 503 the moment a
  shutdown starts. The server then keeps serving for a few seconds so a load
  balancer notices, stops accepting, and waits for in-flight requests before
  the process exits.
- **Size limits**: a sealed value is at most 1 MiB, and no route reads more
  than 1.5 MiB of body, the unauthenticated ones included. Over either is a
  413, and a field over its limit is a 422
  ([ADR 31](docs/adr/0031-request-body-and-value-size-limits.md)).
- **Content-Security-Policy**: the web UI is served under a strict one, sent as
  a header, with the hashes of the build's inline scripts computed at startup
  ([ADR 32](docs/adr/0032-content-security-policy-for-the-web-ui.md)).
- **Paged lists**: `GET /objects`, `/tokens`, `/consumer-tokens` and
  `/credentials` return one page, 50 rows by default and at most 500, with
  `X-Total-Count` for the rest
  ([ADR 34](docs/adr/0034-lists-are-one-page-by-default.md)).
- **Rate limiting**: none in the server. The reverse proxy in front of it
  limits the unauthenticated and token-checked routes
  ([ADR 30](docs/adr/0030-rate-limiting-is-the-reverse-proxys-job.md)).

## Why it's built this way

The reasoning behind each of those choices - what was tried and rejected,
and why - is recorded as it's decided, in
[`docs/adr/`](docs/adr/README.md), which has an index. Read the ADRs there for
the "why"; this file is only the current shape.

An OpenSpec change's own `design.md` (under `openspec/changes/`) is that
one change's working paper, not a durable record - it gets archived once
the change ships. A decision worth remembering after that gets its own ADR
here, not left to be dug out of the archive.
