# 46. The owner key stays X25519 for now

## Status

Accepted. Extends [ADR 21](0021-escrowed-identity-prf-wrapping.md).

## Context

age 1.4.0 and `age-encryption` 0.4.0 generate post-quantum hybrid keys by
default and refuse to seal one file to hybrid and X25519 recipients together
([age 1.4.0](https://github.com/FiloSottile/age/releases/tag/v1.4.0),
[`age-encryption` 0.4.0](https://github.com/FiloSottile/typage/releases/tag/v0.4.0),
[why](https://age-encryption.org/pq-warning)).

The owner key, which lets the web UI read a secret back and re-seal it, is
X25519. So is every consumer key registered on the day of this decision. The
server also accepts hybrid consumer keys (`age1pq1...`), and that already has
a catch: `hush-hush-cli`, on age 1.4.0, refuses to seal to such a consumer and
an X25519 recipient at once, the owner's copy included. The web app, on
`age-encryption` 0.3.1, still seals the mix, and the X25519 stanza leaves that
file no safer than X25519.

## Decision

Don't move to post-quantum keys yet.

- The web app keeps generating an X25519 owner key and holds `age-encryption`
  at 0.3.1. Dependabot ignores its minor and major bumps.
- The server keeps accepting hybrid consumer keys. Such a consumer works in the
  CLI as long as every recipient of the secret is hybrid.

Moving means changing the owner key and every consumer key together, and each
consumer's private key lives with that consumer. Nothing forces that today.

Look again when a consumer needs a hybrid key on a secret that also has an
X25519 recipient, or when `age-encryption` ships a security fix that 0.3.x
doesn't get.

## Migration path

When the answer changes:

1. Each consumer generates a hybrid key with `age-keygen -pq` and keeps the old
   one, so it can still open what's sealed now. Don't register it yet: a
   registered key is used for the next write.
2. The web app moves to `age-encryption` 0.4 or later, makes a hybrid owner
   key, and wraps it for every passkey and the recovery phrase. It keeps the
   old key to open existing values.
3. In one pass, register the hybrid consumer keys and re-seal every secret to
   hybrid recipients only. A secret with no owner copy needs its value typed or
   piped in again.
4. Consumers drop their old keys, and the server stops accepting X25519 ones.

## Consequences

- Stored ciphertext stays open to someone who copies it now and has a quantum
  computer later. Rotate a secret that would still matter then.
- A hybrid consumer can't share a secret with the owner's copy from the CLI.
