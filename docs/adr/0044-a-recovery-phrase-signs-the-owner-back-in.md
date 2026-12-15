# 44. A recovery phrase signs the owner back in

## Status

Proposed. Extends [ADR 21](0021-escrowed-identity-prf-wrapping.md) and keeps to
[ADR 30](0030-rate-limiting-is-the-reverse-proxys-job.md).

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

The browser derives a second secret from the phrase's seed with HKDF-SHA-256,
an empty salt (the seed is 512 bits) and its own `info` string,
`hush-hush/escrowed-identity/recovery-sign-v1`. The wrap key already uses
`recovery-wrap-v1`, so the two keys stay separate: the server's verifier can't
help open the blob. That secret is the seed of an Ed25519 key pair. The server
stores only the public key, in a new `users.recovery_verifier` column, and
checks signatures with Go's `crypto/ed25519`. It never sees the phrase, the
seed or the private key.

The browser signs with `@noble/curves`, which becomes a direct, exactly pinned
dependency (age-encryption pulls it in today, which isn't a pin of ours).
`WebCrypto`'s Ed25519 can't import a seed, so it isn't used.

`H` below is SHA-256 throughout.

Every signature covers a domain-separated message: a label that names the
operation (`recover-prove-v1`, `recover-complete-v1`, `recover-complete-new-v1`,
`phrase-replace-v1`, `register-escrow-v1`)
followed by length-prefixed fields, so no two operations or field splits can
produce the same bytes.

### Recovery is three calls

1. `POST /auth/recover/begin` returns an id and a challenge. It keeps no state
   and never reads `users`. The id is `expiry || nonce || mac`. The `mac` is
   a `HMAC` (label `recover-id-v1`) under a key the server makes at start-up and
   keeps in memory only
   (its config has no secret to reuse, and a restart voids only ids under two
   minutes old). The challenge is a second `HMAC` of the id's expiry and
   nonce, not its MAC, under the same key with its own label,
   `recover-challenge-v1`. A begin flood therefore grows nothing.
   Comparisons are constant-time.
2. `POST /auth/recover/prove` takes the id and a signature by the stored
   verifier over `recover-prove-v1 || id || challenge`. There is one owner, so
   it carries no user identifier. The server checks the `mac`, the expiry (two
   minutes) and the signature. Only on success does it write a row to
   `recovery_ceremonies`. The row lives 30 minutes, not two, because the owner
   creates a passkey, writes down 12 words and presses Finish inside it. The
   begin id keeps two minutes, since `prove` follows `begin` at once. The row
   has its own random 128-bit secret, stored only as its SHA-256, a
   separate unique column for the begin nonce, the WebAuthn session data for a
   new passkey, and an expiry. The response carries the creation options and
   sets a `Secure`, `HttpOnly`, `SameSite=Strict` cookie holding the row's
   secret, scoped to `Path=/auth/recover/complete` with a 30-minute
   `Max-Age`. The `__Host-` cookie prefix needs `Path=/`, so it isn't used. The
   secret has nothing to do with the nonce, so an id seen in
   a log or by an extension can't forge it. The body also carries a public
   ceremony id, which isn't the secret, and the owner's
   `recovery_wrapped_identity`, since the browser can't open the identity
   without it. Only someone who holds the phrase can add a row.
3. `POST /auth/recover/complete` needs that cookie, and the cookie isn't
   enough. The request carries the new passkey's attestation, the identity
   wrapped under the new passkey, a new recovery blob and the new verifier,
   and a signature by the stored (old) verifier over
   `recover-complete-v1 || ceremony id || H(payload)`. The cookie secret isn't
   signed, because page script can't read a `HttpOnly` cookie. The server
   checks it separately, and also checks that the id names the same row.
   `H(payload)` hashes the wrapped identity, the new blob and the new
   verifier as length-prefixed fields in that fixed order. The attestation
   isn't in the hash: it only verifies against the challenge of the ceremony
   the cookie names, so it can't come from another ceremony. A
   second signature by the new verifier over `recover-complete-new-v1 ||
   ceremony id || H(payload)` proves the client holds the new key. One
   transaction then consumes
   the row, stores the new passkey, deletes every old passkey, every session,
   the old phrase and every other open ceremony row, writes the new blob,
   verifier, `recovery_created_at` and `last_recovery_at`, adds a
   `recovery_used` audit entry, and starts a session the way a sign-in does: a
   new id and a new CSRF token, as ADR 13 sets out. It never changes
   `public_key`, and it rejects an empty blob or verifier. Secrets, consumers
   and tokens stay.

When the 30 minutes pass, nothing has changed: the old passkeys, sessions and
phrase all still work, and the owner starts again from the phrase. The limit
is 30 minutes. Starting over isn't the "extend" WCAG 2.2.1 asks for (a warning,
then at least 20 seconds to extend with a simple action, at least ten times),
and the criterion's other options, turning the limit off or adjusting it,
aren't offered either. The limit is a security timeout. We don't claim the
essential exception, so this is a recorded departure from 2.2.1. The two minutes
between `begin` and `prove` is a limit too,
but the browser runs both calls at once, so the owner never waits on it. The
page shows an expiry message: "This took too long, so nothing changed. Your old
phrase still works, and the new one doesn't. Start again." There is no
countdown.

A used nonce stays recorded until its id expires, in a `recovery_nonces`
table of its own that `complete`'s deletes spare, so replaying a `prove`
request mints no second row even after the ceremony row is gone. A
rolled-back transaction leaves the row. Two concurrent completes can't both
win, because `complete` reads the stored verifier, checks the old-verifier
signature and consumes the row all inside one write transaction, and the
first commit changes the verifier the second must match. Each write sweeps
expired rows and nonces.

The identity key doesn't change, so every secret sealed to it still opens.

### A wrong phrase, no phrase and a stale challenge look the same

`begin` never reads `users`, so it answers alike for every account state.
`prove` and `complete` answer one 401 with one body and no varying headers for
a bad MAC, an expired id, a used nonce, a bad signature, no verifier, a missing
cookie and a failed attestation. With no verifier, `prove` still runs one
Ed25519 verification, against a fixed dummy key whose private half nobody
knows, and discards the result, so "no phrase" and "wrong
phrase" cost the same.

### No lockout, so a stranger can't lock the owner out

The server keeps no failure counter and no table a caller without the phrase
can fill. A failed attempt changes no state. An attacker can't evict the
owner's challenge, because a challenge isn't stored.

A throttled call answers 429, and the screen says "Too many tries. Wait a
while, then try again." It can't promise a wait, since the proxy sets it. ADR
30 notes the spec doesn't list a 429, because the proxy sends it, so the UI
handles one the spec never documents.

Throttling stays the reverse proxy's job, as ADR 30 says, and the README names
`/auth/recover/` as a route to limit. Without a proxy there is no throttle.
That is acceptable only because the phrase has 128 bits; the limit keeps noise
and load down and isn't what protects the account.

### Replacing the phrase while signed in

Replacement gets its own operation, `PUT /auth/recovery-phrase`. It doesn't
loosen `Register` or `requireSameEscrow`, and `public_key` stays write-once.
It needs a session, the CSRF token and a fresh user-verified WebAuthn
assertion, so a stolen session cookie alone can't plant a new verifier. It
takes one passkey prompt, in this order:

1. The browser makes the new phrase and its verifier. The blob can't exist
   yet: it wraps the identity, which step 3 opens.
2. `POST /auth/recovery-phrase/begin` takes the new verifier. It stores the
   nonce, the verifier and the session id in one ceremony row of kind
   `phrase-replace`, and `PUT` later reads the verifier from that row, so the
   client re-sends nothing the server holds. The row is single-use and scoped
   to that session, so a captured login assertion can't be reused. The WebAuthn
   challenge is `SHA-256(lp(label) || lp(nonce) || lp(new verifier))` with
   label `phrase-replace-challenge-v1` and `lp` a 4-byte big-endian length
   prefix. The assertion requires user verification. The row lives 30 minutes,
   so there's time to write the phrase down, and expiry changes nothing.
3. One assertion proves presence and, through the PRF extension, opens the
   identity the new blob wraps. The browser strips the PRF result from the
   assertion before it sends it, so the server never asks for the extension.
   The browser then wraps the identity into the new blob. An account with no
   identity yet follows the section below: the browser makes the identity
   here, then wraps it.
4. The new verifier signs `phrase-replace-v1 || nonce || H(public_key,
   wrapped_identity, blob)`, with absent fields included as zero-length. This
   proves the client holds the key and binds the blob to this change.

The operation changes the blob, verifier and `recovery_created_at` in one
write. The first version of it doesn't write an audit entry or accept an
account with no identity yet: the audit log is per object, so an entry for the
account needs its own design, and an account with no identity answers 409.

Adding a passkey needs a passkey login in the last five minutes, not just a
session. A stolen session therefore can't register one first and then pass the
assertion: the server answers 401 to `/auth/register/begin` and `/finish`
until the owner taps an existing passkey. The first-ever registration, with
no passkey yet, is unchanged.

Making a phrase needs the browser to hold the identity, so it needs a PRF
passkey. A session whose passkey can't do that gets "Try another passkey, or
add one that can." Opening the identity with the old phrase instead isn't
designed here.

### A phrase is confirmed before it is stored

The new phrase is generated in the browser, shown, and confirmed by the owner
(a tick box reading "I've saved this phrase somewhere safe") before the
upload, for recovery and for replacement. Once `complete` commits, the old
phrase is gone, and a tab that
died before the new one was shown would leave the identity recoverable from
nowhere if the new passkey had no PRF wrap. Before upload the client also
derives the verifier from the phrase, opens its own blob and compares, so a
phrase that wouldn't sign in is caught at once. An authenticator credential
left behind by a failed `complete` is harmless.

### A phrase has a date

`users.recovery_created_at` records when the current phrase was made, and
Settings shows it. A phrase made before this column and its verifier existed
has neither, so it can't be used to sign in. Those accounts see "Not set up"
and set a new one while signed in.

### A first registration signs what it stores

Every new install starts here. `/auth/register/finish` accepts and stores
`recovery_verifier` on the first registration. The blob and verifier are
required together: a verifier without a blob, or a verifier and signature
without each other, is refused, and one with neither signs nothing and needs no
`register-escrow-v1` signature. A blob with no verifier is still accepted while
clients from before the verifier exist; it stores no verifier and no date, so
Settings shows "Not set up". The server may refuse it once the web client sends
both. The server
sets `recovery_created_at` itself and never reads it from the client. The
registration challenge is the one in the consumed ceremony session, not a new
field. The new verifier signs `register-escrow-v1 || registration challenge ||
H(public_key, blob, verifier)`, every field length-prefixed, a fifth label
beside the four above. The signature proves the browser holds the key for the
verifier it uploads, and binds the verifier to this registration, not another.

### An account with no escrowed identity

It has no phrase to make: `CurrentUserPublicKey` is empty and the owner
recipient isn't offered. Setting one up must not mean creating another
passkey. So `PUT /auth/recovery-phrase` also accepts `public_key` and a wrapped
identity for the asserting passkey if it has PRF, and writes them only where
`public_key IS NULL`. The signature by the new verifier covers those fields too,
and
the owner still gives one fresh assertion, so it stays one prompt. The signed
message is `phrase-replace-v1 || nonce || H(public_key, wrapped_identity,
blob)`, and the two fields that may be absent are always included, as
zero-length fields, so there is one format. The writes happen in one
transaction and only where `public_key IS NULL`. If `public_key` is already
set and the request sends one, the server answers 409 and writes nothing.
`/auth/register/finish` then refuses `public_key`, a recovery blob or a
verifier from a signed-in caller, which closes the session-only path
`registrationIsAuthorized` allows today. It still takes the per-credential
wrapped identity, which is how a signed-in owner adds a passkey with PRF. No
secret was sealed to a key the owner
lacks, since the owner recipient is only offered once a key exists. A secret
sealed to the owner's key after the identity is lost with no phrase is the
unrecoverable case ADR 21 already names.

### The owner is told in the audit log

hush-hush has no email. Recovery and replacing the phrase each write an audit
entry (`recovery_used`, `recovery_phrase_replaced`), and Settings shows the
date of the last recovery. A recovery also ends every session, and the
owner's old passkeys stop working. For an owner who never looks, that is the
signal.

## Departures from NIST guidance on recovery codes

The NIST digital identity guidelines on
[saved recovery codes](https://pages.nist.gov/800-63-4/sp800-63b/events/) ask
for 64 random bits or more, throttling, hashed storage, replacement after use,
and a notification on replacement and recovery.

- **Phishing resistance is lost for this route.** A passkey is bound to the
  origin. A typed phrase can be harvested by a lookalike page or by script in
  the page, and it gives full account takeover. ADR 32's content security
  policy limits the script case. The phrase is a break-glass credential, and
  the UI should say so.
- **A public verifier instead of a hash.** Both stop the server from learning
  the phrase. With 128 random bits a stolen verifier can't be ground back to
  the phrase, and the encrypted blob is an equal offline oracle anyway.
- **Throttling at the proxy.** ADR 30 already decided this. It depends on a
  proxy being there, and 128 bits is what makes that acceptable.
- **Notification in the app only.** There is no email or phone to notify. This
  doesn't meet the rule's letter.
- **Replacement after use is met.** A recovery replaces the phrase.

## Consequences

- Three new columns, `recovery_verifier`, `recovery_created_at` and
  `last_recovery_at` (the date Settings shows), added with
  `addColumnIfMissing`, and the tables `recovery_ceremonies` and
  `recovery_nonces`.
- An account with an identity but no passkey holding a wrapped copy of it can't
  make a usable phrase, and adding a PRF passkey doesn't change that, because
  nothing can open the identity to wrap it. Only the old phrase could, and that
  isn't designed here.
- A new table also holds the replace challenge (nonce, new verifier, session).
- Five new operations in `api/openapi.yaml`. They carry `x-mcp-excluded` (a
  browser ceremony an agent can't perform) and `x-cli-excluded`, with the
  reason that the phrase never leaves the browser.
- The server holds a `HMAC` key for challenges, random at start-up and in
  memory only.
- An owner who has lost the phrase and every passkey is still locked out. That
  case stays the README's "Starting over without a passkey".
- Anyone holding the phrase is the owner. It has the same weight as a passkey
  and must be kept as carefully.
