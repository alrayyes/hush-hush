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
// ceremonies, and refuses a begin nonce that has proved before.
func (s *Store) SaveRecoveryCeremony(ctx context.Context, c RecoveryCeremony) error {
	if _, err := s.execWrite(ctx,
		`DELETE FROM recovery_ceremonies WHERE expires_at < ?`, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return fmt.Errorf("clean up recovery ceremonies: %w", err)
	}

	if _, err := s.execWrite(ctx,
		`INSERT INTO recovery_ceremonies (id, secret_hash, begin_nonce, data, created_at, expires_at)
		VALUES (?, ?, ?, ?, ?, ?)`,
		c.ID, c.SecretHash, c.BeginNonce, c.Data, c.CreatedAt, c.ExpiresAt); err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed: recovery_ceremonies.begin_nonce") {
			return ErrRecoveryNonceUsed
		}

		return fmt.Errorf("save recovery ceremony: %w", err)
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
