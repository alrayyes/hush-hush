# 41. Used-by takes a credential

## Status

Accepted. Partially supersedes [ADR 2](0002-unauthenticated-read-path-with-audit-log.md).

## Context

[ADR 24](0024-consumer-scoped-read-tokens.md) made reading a secret take a
credential. `GET /objects/{slug}/used-by` stayed open, so anyone who could
reach the server could learn whether a name exists and which consumers use it.

## Decision

It takes what `GET /objects/{slug}` takes: a write token, a session, or a
consumer read token whose consumer is in `used_by`. A consumer token outside
that list gets the 404 an unknown name would.

## Consequences

- A breaking change: a call without a credential now gets 401.
- Clients send their token when asking.
