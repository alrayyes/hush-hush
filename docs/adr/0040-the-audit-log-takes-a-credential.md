# 40. The audit log takes a credential

## Status

Accepted. Partially supersedes [ADR 2](0002-unauthenticated-read-path-with-audit-log.md).

## Context

ADR 2 left reads unauthenticated and made the audit log the control on them, and
the log was as open as the reads. Since
[ADR 24](0024-consumer-scoped-read-tokens.md), reading a secret takes a
credential. The log still didn't, so anyone who could reach the server could
read which secrets exist, who fetched them, when and from which address.

## Decision

`GET /audit-log` and `GET /audit-log/filter-options` take a write token or a
session, the same gate as `GET /objects`.

A consumer read token is refused. It's scoped to the objects that list the
consumer, and the log covers all of them.

A browser opening `/audit-log` still gets the page
([ADR 18](0018-audit-log-route-collision-content-negotiation.md)), which sends a
signed-out visitor to the login page.

## Consequences

- A breaking change: a script that reads the log without a token now gets 401.
- Clients send their token when reading the log.
