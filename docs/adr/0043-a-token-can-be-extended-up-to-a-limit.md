# 43. A token can be extended up to a limit

## Status

Accepted. Extends [ADR 29](0029-token-lifetime-default-and-maximum.md) and the
in-place changes of [ADR 23](0023-token-rotation-in-place.md).

## Context

A token near its expiry could only be rotated, which issues a new secret and
means redeploying it everywhere it is used. An owner who just wants more time
had no way to say so
([#1352](https://github.com/alrayyes/hush-hush/issues/1352)). Letting expiry
move without a limit would turn the 365-day maximum of ADR 29 into a
suggestion, since one request could push a token out again each day.

## Decision

- `secret_issued_at` is a new column on `write_tokens` and `consumer_tokens`.
  It is set when a token is issued and again on rotate, never on extend. An
  existing token gets the upgrade time, not its `created_at`, so no token is
  born past its limit. The migration only fills empty values, so a second start
  changes nothing.
- A token can live at most **365 days from `secret_issued_at`**. The API shows
  that date as the read-only `extendable_until` on an active token. Rotating
  restarts the count, because a rotation is a new secret.
- `POST /tokens/{id}/extend` and `POST /consumer-tokens/{id}/extend` take
  `ttl_seconds`, counted from now, behind a session and a CSRF token. A bearer
  token may not extend itself. The secret stays the same.
- A request up to 24 hours past the limit is capped to it, so "a year" typed a
  few hours late still works. Further past it is a 422 that names the limit
  date. An unknown id is a 404. A revoked or expired token, or one that already
  lasts that long, is a 409. Zero or less is a 400.
- The update is conditional on the token still being unrevoked and unexpired,
  so a revoke at the same moment wins.
- `allowed_actions` gains `extend` while the token is short of its limit.
- One structured log line (`token extended`) records each extension. An audit
  log entry is tracked separately in
  [#1356](https://github.com/alrayyes/hush-hush/issues/1356).
- Both operations carry `x-mcp-excluded`: keeping a credential alive is the
  owner's decision, so an agent's token must not do it for itself.

## Consequences

- The ceiling in ADR 29 still holds for the life of one secret. A token can
  outlive a year only by being rotated, which is the point at which its users
  have to be given the new secret anyway.
- The limit constant lives in `internal/api` (`MaxTokenTTL`) and the store
  takes it as an argument, so the store has no policy of its own.
