package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// backfillOwnership ensures exactly one users row exists - the
// pre-existing admin account, modelled as a real row instead of an
// implicit fact about the schema (openspec/changes/client-side-
// encryption/design.md) - and that every pre-existing
// webauthn_credentials/objects row left with no owner by migrateColumns
// gets backfilled to reference it. Runs on every Open() alongside
// migrateColumns: ALTER TABLE ADD COLUMN's DEFAULT can't be a freshly
// generated id, so this needs real backfill logic rather than a column
// definition. Both the insert and the two updates below are themselves
// idempotent (WHERE user_id/owner_id IS NULL matches nothing once
// already backfilled), so running this on every Open, not just the
// first, is safe.
//
// There is exactly one user in this change's scope - multi-user is
// explicitly deferred (design.md's Non-Goals) - so there's nothing here
// yet that creates a second row or picks among more than one.
func backfillOwnership(db *sql.DB) error {
	userID, err := soleUserID(db)
	if err != nil {
		return err
	}

	if _, err := db.Exec(`UPDATE webauthn_credentials SET user_id = ? WHERE user_id IS NULL`, userID); err != nil {
		return fmt.Errorf("backfill credential owner: %w", err)
	}

	if _, err := db.Exec(`UPDATE objects SET owner_id = ? WHERE owner_id IS NULL`, userID); err != nil {
		return fmt.Errorf("backfill object owner: %w", err)
	}

	return nil
}

// soleUserID returns the id of the one existing users row, inserting it
// first (with a freshly generated id, the same randomHex convention
// tokens.go's CreateWriteToken already uses for an id, rather than
// adding a UUID-library dependency for this one column) if the table is
// still empty.
func soleUserID(db *sql.DB) (string, error) {
	var id string

	switch err := db.QueryRow(`SELECT id FROM users LIMIT 1`).Scan(&id); {
	case err == nil:
		return id, nil
	case !errors.Is(err, sql.ErrNoRows):
		return "", fmt.Errorf("select existing user: %w", err)
	}

	newID, err := randomHex(16)
	if err != nil {
		return "", fmt.Errorf("generate user id: %w", err)
	}

	if _, err := db.Exec(
		`INSERT INTO users (id, created_at) VALUES (?, ?)`,
		newID, time.Now().UTC().Format(time.RFC3339),
	); err != nil {
		return "", fmt.Errorf("insert backfilled user: %w", err)
	}

	return newID, nil
}

// CurrentUserID returns the id of the sole existing users row. There is
// exactly one user in this change's scope (design.md's Non-Goals) -
// Open's own backfillOwnership guarantees a users row always exists by
// the time this is called, so this is a plain lookup rather than another
// insert-if-missing.
func (s *Store) CurrentUserID(ctx context.Context) (string, error) {
	var id string

	if err := s.db.QueryRowContext(ctx, `SELECT id FROM users LIMIT 1`).Scan(&id); err != nil {
		return "", fmt.Errorf("select current user: %w", err)
	}

	return id, nil
}

// CurrentUserPublicKey returns the sole existing user's escrowed writer
// identity public key - the age recipient string the web UI offers as an
// additional sealing recipient when the owner-recipient opt-in checkbox is
// checked (openspec/changes/client-side-encryption/specs/secret-objects/
// spec.md's "Opt-in owner-recipient inclusion at create time" requirement).
// Empty if the sole user hasn't completed a first registration yet (no
// escrowed identity generated - SetUserEscrow never called), never an
// error for that case: there's nothing wrong, just nothing to offer yet.
func (s *Store) CurrentUserPublicKey(ctx context.Context) (string, error) {
	var publicKey sql.NullString

	if err := s.db.QueryRowContext(ctx, `SELECT public_key FROM users LIMIT 1`).Scan(&publicKey); err != nil {
		return "", fmt.Errorf("select current user public key: %w", err)
	}

	return publicKey.String, nil
}

// setUserEscrowQuery's recovery_verifier and recovery_created_at stay NULL when
// the caller has no verifier: a phrase made before the verifier existed has none.
const setUserEscrowQuery = `UPDATE users SET public_key = ?, recovery_wrapped_identity = ?,
	recovery_verifier = ?, recovery_created_at = ? WHERE id = ? AND public_key IS NULL`

// SetUserEscrow records the escrowed writer identity's public key and its
// recovery-phrase-wrapped private key copy against id, once
// (openspec/changes/client-side-encryption/specs/users/spec.md's
// "Escrowed identity generated once" scenario). A no-op if that user
// already has a public key recorded: the client decides when a
// registration is the account's first (getAuthStatus's bootstrapped ==
// false) and only sends these fields then, but the server never trusts
// that alone - overwriting an already-escrowed identity from a later
// registration would silently strand every credential's existing wrapped
// copy, which was wrapped against the original identity, not a new one.
func (s *Store) SetUserEscrow(ctx context.Context, id, publicKey, recoveryWrappedIdentity string) error {
	if _, err := s.execWrite(ctx, setUserEscrowQuery, publicKey, recoveryWrappedIdentity, nil, nil, id); err != nil {
		return fmt.Errorf("set user escrow: %w", err)
	}

	return nil
}

// ErrNoEscrowedIdentity is what ReplaceRecoveryPhrase returns for an account
// that has no escrowed identity yet: there is nothing for a new phrase to wrap.
var ErrNoEscrowedIdentity = errors.New("no escrowed identity to replace a recovery phrase for")

// ReplaceRecoveryPhrase swaps the recovery blob, its verifier and the time it
// was made, together, so a blob never sits beside another phrase's verifier.
func (s *Store) ReplaceRecoveryPhrase(ctx context.Context, blob, verifier, createdAt string) error {
	res, err := s.execWrite(ctx,
		`UPDATE users SET recovery_wrapped_identity = ?, recovery_verifier = ?, recovery_created_at = ?
		WHERE public_key IS NOT NULL`, blob, verifier, createdAt)
	if err != nil {
		return fmt.Errorf("replace recovery phrase: %w", err)
	}

	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("replace recovery phrase: %w", err)
	}

	if n == 0 {
		return ErrNoEscrowedIdentity
	}

	return nil
}

// SetRecoveryIdentity stores the escrowed identity's public key with the first
// recovery phrase, and the asserting passkey's own wrapped copy when it has
// one, in one transaction. It writes only where public_key IS NULL, and
// returns ErrEscrowExists, having written nothing, when an identity is
// already there.
func (s *Store) SetRecoveryIdentity(ctx context.Context, publicKey, blob, verifier, createdAt, credentialID, wrapped string) error {
	tx, release, err := s.beginWrite(ctx)
	if err != nil {
		return err
	}
	defer release()
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx, `UPDATE users SET public_key = ?, recovery_wrapped_identity = ?,
		recovery_verifier = ?, recovery_created_at = ? WHERE public_key IS NULL`, publicKey, blob, verifier, createdAt)
	if err != nil {
		return fmt.Errorf("set recovery identity: %w", err)
	}

	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return ErrEscrowExists
	}

	if wrapped != "" {
		res, err := tx.ExecContext(ctx, `UPDATE webauthn_credentials SET wrapped_identity = ? WHERE id = ?`,
			wrapped, credentialID)
		if err != nil {
			return fmt.Errorf("set wrapped identity: %w", err)
		}

		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return ErrCredentialNotFound
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit recovery identity: %w", err)
	}

	return nil
}

// CurrentUserRecoveryCreatedAt returns when the owner's recovery phrase was
// made, empty for a phrase made before verifiers existed or no phrase at all.
func (s *Store) CurrentUserRecoveryCreatedAt(ctx context.Context) (string, error) {
	var createdAt sql.NullString

	if err := s.db.QueryRowContext(ctx, `SELECT recovery_created_at FROM users LIMIT 1`).Scan(&createdAt); err != nil {
		return "", fmt.Errorf("select recovery created at: %w", err)
	}

	return createdAt.String, nil
}
