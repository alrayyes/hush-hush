# 44. A recovery phrase signs the owner back in

## Status

Proposed. Extends [ADR 21](0021-escrowed-identity-prf-wrapping.md) and
keeps to [ADR 30](0030-rate-limiting-is-the-reverse-proxys-job.md).

## Context

Lose every passkey and the owner is locked out, with the data intact but no way
to reach it short of editing the database
([#1343](https://github.com/alrayyes/hush-hush/issues/1343)). The recovery
phrase exists already: 12 BIP-39 words (128 bits), and `users` holds
`recovery_wrapped_identity`, the writer identity sealed under a key derived
from it. The server can't tell a right phrase from a wrong one, because only
the browser can open the blob. So today the phrase restores the identity key
but doesn't sign anyone in.

A way in that skips the passkey is a second front door. It has to be decided
before a screen exists.

## Decision

### The server checks a public verifier

The browser derives a second secret from the phrase's seed with HKDF-SHA-256
and its own `info` string, `hush-hush/escrowed-identity/recovery-sign-v1`. The
wrap key already uses `recovery-wrap-v1`, so the two keys stay separate: the
server's verifier can't help open the blob. That secret is the seed of an
Ed25519 key pair. The server stores only the public key, in a new
`users.recovery_verifier` column. It never sees the phrase, the seed or the
private key.

Setting a phrase sends the wrapped blob and the verifier together, and the
server writes both in one statement.

### Recovery is three calls and one transaction

1. `POST /auth/recover/begin` returns a random 32-byte challenge and its id.
2. `POST /auth/recover/prove` takes the id and the signature over the
   challenge. If it verifies, the server returns WebAuthn creation options for
   a new passkey, bound to that id.
3. `POST /auth/recover/complete` takes the new passkey's attestation, the
   identity wrapped under the new passkey, and a fresh recovery blob with its
   verifier. One transaction then does all of this: stores the new passkey,
   deletes every old passkey, every session and the old phrase, writes the new
   blob, verifier and `recovery_created_at`, and starts a session. Secrets,
   consumers and tokens stay as they are.

Challenges live in a small table with a two-minute life and are deleted when
read, so each one works once. The identity key doesn't change, so every secret
sealed to it still opens.

### A wrong phrase, no phrase and a stale challenge look the same

`begin` always answers 200 with a challenge, whether or not the account has a
verifier. `prove` and `complete` answer one 401 with one body for a bad
signature, no verifier, an expired id, a used id and an unknown id, and do the
same work on each path. The caller learns nothing about which it was.

### No lockout, so a stranger can't lock the owner out

The server keeps no failure counter, per account or otherwise. A counter on
one owner would let anyone who can reach the server block recovery. A failed
attempt changes no state except spending its own challenge, and challenges
don't interact. The table is capped (the oldest rows go first once it holds
1000) so a flood can't grow it without bound.

Throttling stays the reverse proxy's job, as ADR 30 says. The README names
`/auth/recover/` as a route the proxy should limit. With 128 bits, online
guessing isn't the threat the limit is for; it keeps noise and load down.

### A phrase has a date

`users.recovery_created_at` records when the current phrase was made, and
Settings shows it. A phrase made before this column and its verifier existed
has neither, so it can't be used to sign in. Those accounts see "no usable
phrase" and set a new one while signed in. Replacing a phrase is allowed: the
write-once rule on the escrow columns changes for the phrase and the verifier
only, and the public key stays write-once.

### An account with no escrowed identity

It has no phrase to make: `CurrentUserPublicKey` is empty and the owner
recipient isn't offered. Setting up a phrase there is a registration with an
identity attached, which `requireSameEscrow` already allows while `public_key`
is NULL. Nothing was ever sealed to a key the owner doesn't have, since the
owner recipient is only offered once a key exists.

### The owner is told in the audit log

hush-hush has no email. Recovery and replacing the phrase each write an audit
entry (`recovery_used`, `recovery_phrase_replaced`), and Settings shows the
date of the last recovery. A recovery also ends every session, so anyone
holding an old one is signed out.

## Departures from NIST guidance on recovery codes

The NIST digital identity guidelines on [saved recovery codes](https://pages.nist.gov/800-63-4/sp800-63b/events/)
asks for 64 random bits or more, throttling, hashed storage, replacement after
use, and a notification on replacement and recovery.

- **A public verifier instead of a hash.** Both stop the server from learning
  the phrase. With 128 random bits a stolen verifier can't be ground back to
  the phrase, which is the case a hash exists for.
- **Throttling at the proxy.** ADR 30 already decided this. The server has no
  per-address view behind a proxy.
- **Notification in the app only.** There is no email or phone to notify. The
  audit log and Settings carry it, and an owner who doesn't look sees nothing.
  This doesn't meet the rule's letter.

## Consequences

- Two new columns, `recovery_verifier` and `recovery_created_at`, added with
  `addColumnIfMissing`, and a `recovery_challenges` table.
- Three new operations in `api/openapi.yaml`. They carry `x-mcp-excluded`
  (a browser ceremony an agent can't perform) and `x-cli-excluded`, with the
  reason that the phrase never leaves the browser.
- An owner who has lost the phrase and every passkey is still locked out. That
  case stays the README's "Starting over without a passkey".
- Anyone holding the phrase is the owner. It has the same weight as a passkey
  and must be kept as carefully.
