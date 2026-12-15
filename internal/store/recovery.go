package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// ErrRecoveryNonceUsed is what SaveRecoveryCeremony returns when the begin
// nonce already proved once.
var ErrRecoveryNonceUsed = errors.New("recovery begin nonce already used")

// RecoveryCeremony is a recovery sign-in that proved the phrase. Data is the
// go-webauthn session for the new passkey, opaque to this package.
type RecoveryCeremony struct {
	ID         string
	SecretHash string
	BeginNonce string
	Data       []byte
	CreatedAt  string
	ExpiresAt  string
}

// CurrentUserRecovery returns the owner's recovery verifier and the identity
// wrapped under the recovery phrase. Either is empty when the account has none.
func (s *Store) CurrentUserRecovery(ctx context.Context) (verifier, wrapped string, err error) {
	var v, w sql.NullString

	if err := s.db.QueryRowContext(ctx,
		`SELECT recovery_verifier, recovery_wrapped_identity FROM users LIMIT 1`).Scan(&v, &w); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", "", nil
		}

		return "", "", fmt.Errorf("select recovery material: %w", err)
	}

	return v.String, w.String, nil
}

// SaveRecoveryCeremony keeps a proven recovery sign-in. It first drops expired
// ceremonies and spent nonces, and refuses a begin nonce that has proved before.
func (s *Store) SaveRecoveryCeremony(ctx context.Context, c RecoveryCeremony) error {
	now := time.Now().UTC().Format(time.RFC3339)

	if _, err := s.execWrite(ctx, `DELETE FROM recovery_ceremonies WHERE expires_at < ?`, now); err != nil {
		return fmt.Errorf("clean up recovery ceremonies: %w", err)
	}

	if _, err := s.execWrite(ctx, `DELETE FROM recovery_nonces WHERE expires_at < ?`, now); err != nil {
		return fmt.Errorf("clean up recovery nonces: %w", err)
	}

	// One statement checks the spent nonces and inserts, so a completion that
	// spends a nonce in between can't be raced.
	res, err := s.execWrite(ctx,
		`INSERT INTO recovery_ceremonies (id, secret_hash, begin_nonce, data, created_at, expires_at)
		SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM recovery_nonces WHERE nonce = ?)`,
		c.ID, c.SecretHash, c.BeginNonce, c.Data, c.CreatedAt, c.ExpiresAt, c.BeginNonce)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed: recovery_ceremonies.begin_nonce") {
			return ErrRecoveryNonceUsed
		}

		return fmt.Errorf("save recovery ceremony: %w", err)
	}

	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return ErrRecoveryNonceUsed
	}

	return nil
}

// ErrRecoveryMaterialMissing is what CompleteRecovery returns when the new
// recovery blob or verifier is empty.
var ErrRecoveryMaterialMissing = errors.New("recovery blob or verifier missing")

// RecoveryCompletion is everything a finished recovery sign-in writes at once.
type RecoveryCompletion struct {
	CeremonyID string
	// OldVerifier is the verifier the request was signed against. The swap
	// refuses to run if the phrase was replaced since, so a ceremony proved
	// with a retired phrase can't finish.
	OldVerifier      string
	Credential       Credential
	RecoveryBlob     string
	RecoveryVerifier string
	Session          Session
	IP               string
}

// CompleteRecovery consumes the ceremony and swaps the owner's sign-in
// material in one transaction: every old passkey, session, other ceremony and
// the old phrase go, and the new passkey, session and phrase arrive. Nothing
// changes when any step fails.
func (s *Store) CompleteRecovery(ctx context.Context, c RecoveryCompletion) error {
	if c.RecoveryBlob == "" || c.RecoveryVerifier == "" {
		return ErrRecoveryMaterialMissing
	}

	tx, release, err := s.beginWrite(ctx)
	if err != nil {
		return fmt.Errorf("begin recovery completion: %w", err)
	}
	defer release()

	defer func() { _ = tx.Rollback() }()

	now := time.Now().UTC().Format(time.RFC3339)

	if err := consumeRecoveryCeremony(ctx, tx, c.CeremonyID, now); err != nil {
		return err
	}

	var userID string
	if err := tx.QueryRowContext(ctx, `SELECT id FROM users LIMIT 1`).Scan(&userID); err != nil {
		return fmt.Errorf("select owner: %w", err)
	}

	c.Credential.UserID = userID

	if err := swapRecoveryMaterial(ctx, tx, c, userID, now); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit recovery completion: %w", err)
	}

	return nil
}

// consumeRecoveryCeremony removes the ceremony, if it is still live, and every
// other one. The nonces of all of them stay spent until their ids expire.
func consumeRecoveryCeremony(ctx context.Context, tx *sql.Tx, id, now string) error {
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO recovery_nonces (nonce, expires_at)
		SELECT begin_nonce, expires_at FROM recovery_ceremonies`); err != nil {
		return fmt.Errorf("keep spent recovery nonces: %w", err)
	}

	res, err := tx.ExecContext(ctx, `DELETE FROM recovery_ceremonies WHERE id = ? AND expires_at >= ?`, id, now)
	if err != nil {
		return fmt.Errorf("consume recovery ceremony: %w", err)
	}

	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return ErrRecoveryCeremonyNotFound
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM recovery_ceremonies`); err != nil {
		return fmt.Errorf("drop other recovery ceremonies: %w", err)
	}

	return nil
}

// ErrRecoveryCeremonyNotFound is what RecoveryCeremony returns for an id that
// was never saved, was consumed or has expired.
var ErrRecoveryCeremonyNotFound = errors.New("recovery ceremony not found")

// RecoveryCeremony returns the unexpired ceremony saved under id.
func (s *Store) RecoveryCeremony(ctx context.Context, id string) (RecoveryCeremony, error) {
	var c RecoveryCeremony

	err := s.db.QueryRowContext(ctx,
		`SELECT id, secret_hash, begin_nonce, data, created_at, expires_at FROM recovery_ceremonies
		WHERE id = ? AND expires_at >= ?`, id, time.Now().UTC().Format(time.RFC3339),
	).Scan(&c.ID, &c.SecretHash, &c.BeginNonce, &c.Data, &c.CreatedAt, &c.ExpiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return RecoveryCeremony{}, ErrRecoveryCeremonyNotFound
	}

	if err != nil {
		return RecoveryCeremony{}, fmt.Errorf("select recovery ceremony: %w", err)
	}

	return c, nil
}

// RecoveryCeremonyCount is how many ceremonies are saved, expired or not.
func (s *Store) RecoveryCeremonyCount(ctx context.Context) int {
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM recovery_ceremonies`).Scan(&n); err != nil {
		return -1
	}

	return n
}

// CurrentUserLastRecoveryAt is when the owner last signed in with the recovery
// phrase, or empty when they never have.
func (s *Store) CurrentUserLastRecoveryAt(ctx context.Context) (string, error) {
	var at sql.NullString

	err := s.db.QueryRowContext(ctx, `SELECT last_recovery_at FROM users LIMIT 1`).Scan(&at)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("select last recovery: %w", err)
	}

	return at.String, nil
}

// swapRecoveryMaterial runs the writes of a completion inside its transaction.
// The phrase replacement comes after the deletes on purpose: when the stored
// verifier is no longer the one signed against, the whole swap rolls back.
func swapRecoveryMaterial(ctx context.Context, tx *sql.Tx, c RecoveryCompletion, userID, now string) error {
	before := []struct {
		what  string
		query string
		args  []any
	}{
		{"drop passkeys", `DELETE FROM webauthn_credentials`, nil},
		{"drop sessions", `DELETE FROM sessions`, nil},
		{"store passkey", insertCredentialQuery, insertCredentialArgs(c.Credential)},
		{"store session", insertSessionQuery, insertSessionArgs(c.Session)},
	}

	for _, step := range before {
		if _, err := tx.ExecContext(ctx, step.query, step.args...); err != nil {
			return fmt.Errorf("%s: %w", step.what, err)
		}
	}

	res, err := tx.ExecContext(ctx, `UPDATE users SET recovery_wrapped_identity = ?, recovery_verifier = ?,
		recovery_created_at = ?, last_recovery_at = ? WHERE id = ? AND recovery_verifier = ?`,
		c.RecoveryBlob, c.RecoveryVerifier, now, now, userID, c.OldVerifier)
	if err != nil {
		return fmt.Errorf("replace phrase: %w", err)
	}

	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return ErrRecoveryCeremonyNotFound
	}

	if _, err := tx.ExecContext(ctx, `INSERT INTO audit_log (object_id, action, caller, ip, timestamp, actor_type, actor_id, variant_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		userID, string(AuditActionRecoveryUsed), "recovery phrase", nullableString(c.IP), now,
		"user", userID, nil); err != nil {
		return fmt.Errorf("audit: %w", err)
	}

	return nil
}
