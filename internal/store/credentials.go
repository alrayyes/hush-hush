package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ErrCredentialNotFound is returned when no credential exists under a
// given id.
var ErrCredentialNotFound = errors.New("credential not found")

// Credential is one registered WebAuthn passkey. PublicKey, SignCount, and
// AAGUID stay internal to the ceremony logic - only ID, Nickname, and the
// timestamps ever cross the HTTP boundary (api/openapi.yaml's Credential
// schema).
type Credential struct {
	ID         string
	PublicKey  []byte
	SignCount  uint32
	AAGUID     string
	Nickname   string
	CreatedAt  string
	LastUsedAt string // "" means never used

	// BackupEligible records the WebAuthn BE flag captured at
	// registration - go-webauthn's own login validation rejects the
	// ceremony outright if the credential it's handed disagrees with
	// what the live assertion reports (spec: "This should NEVER
	// change"), so this has to be carried through from registration to
	// every later login, not just SignCount (alrayyes/hush-hush#260).
	BackupEligible bool

	// UserID foreign-keys this credential to the users row it belongs to
	// (openspec/changes/client-side-encryption/design.md's "users table
	// and owner_id/user_id foreign keys" decision). Left empty leaves the
	// column NULL - there is exactly one user in this change's scope, so
	// every caller that creates a credential today has one to pass.
	UserID string

	// WrappedIdentity is this credential's own copy of the user's
	// escrowed writer identity private key, wrapped with a key derived
	// from this credential's WebAuthn PRF extension output and
	// base64-encoded - empty for a credential that doesn't support PRF
	// (specs/users/spec.md's "Per-credential wrapping of the escrowed
	// identity" and "PRF support is detected at registration"
	// requirements). Never the identity's plaintext private key - this
	// package stores exactly what the client already wrapped, nothing
	// more.
	WrappedIdentity string
}

const insertCredentialQuery = `INSERT INTO webauthn_credentials (id, public_key, sign_count, aaguid, nickname, created_at, backup_eligible, user_id, wrapped_identity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`

// insertCredentialArgs are insertCredentialQuery's arguments for c.
func insertCredentialArgs(c Credential) []any {
	return []any{
		c.ID, c.PublicKey, c.SignCount, c.AAGUID, c.Nickname, c.CreatedAt, c.BackupEligible,
		// nullableString (audit.go) turns an empty string into a real SQL
		// NULL rather than storing an empty string - both user_id and
		// wrapped_identity are meant to be absent, not blank, when a
		// caller has no value yet (a credential that doesn't support PRF,
		// say).
		nullableString(c.UserID), nullableString(c.WrappedIdentity),
	}
}

// CreateCredential stores a newly registered credential.
func (s *Store) CreateCredential(ctx context.Context, c Credential) error {
	if _, err := s.execWrite(ctx, insertCredentialQuery, insertCredentialArgs(c)...); err != nil {
		return fmt.Errorf("create credential: %w", err)
	}

	return nil
}

// ErrAccountExists is returned for a first registration when a credential is
// already stored.
var ErrAccountExists = errors.New("account already exists")

// ErrEscrowExists is returned for a registration that sends an escrowed
// identity other than the one already recorded.
var ErrEscrowExists = errors.New("account already has a different escrowed identity")

// Registration is everything one WebAuthn registration stores.
type Registration struct {
	Credential Credential

	// PublicKey and RecoveryWrappedIdentity are the user's escrowed identity,
	// recorded as SetUserEscrow does. Empty PublicKey records nothing. Either
	// one differing from an identity already recorded refuses the registration.
	PublicKey               string
	RecoveryWrappedIdentity string

	// RecoveryVerifier is the base64 Ed25519 public key derived from the
	// recovery phrase, which the server checks recovery signatures against. The
	// store records when it arrived. Empty stores none.
	RecoveryVerifier string

	// First marks a registration allowed only because no account existed. It
	// stores nothing if one does by now.
	First bool

	// Session, if set, is the session this registration signs the caller in
	// with.
	Session *Session
}

// Register stores a registration in one transaction. A credential left behind
// without its escrow would close the account to a retried first registration,
// an escrow left behind without its session is one whose recovery phrase the
// caller was never shown, and the "no account yet" check has to still hold when
// the credential is written.
func (s *Store) Register(ctx context.Context, reg Registration) error {
	tx, release, err := s.beginWrite(ctx)
	if err != nil {
		return fmt.Errorf("register: %w", err)
	}
	defer release()
	defer func() { _ = tx.Rollback() }()

	if reg.First {
		if err := requireNoCredential(ctx, tx); err != nil {
			return err
		}
	}

	if err := requireSameEscrow(ctx, tx, reg); err != nil {
		return err
	}

	if err := insertRegistration(ctx, tx, reg); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit registration: %w", err)
	}

	return nil
}

// insertRegistration writes reg's rows.
func insertRegistration(ctx context.Context, tx *sql.Tx, reg Registration) error {
	c := reg.Credential
	if _, err := tx.ExecContext(ctx, insertCredentialQuery, insertCredentialArgs(c)...); err != nil {
		return fmt.Errorf("create credential: %w", err)
	}

	if reg.PublicKey != "" {
		var createdAt any
		if reg.RecoveryVerifier != "" {
			createdAt = time.Now().UTC().Format(time.RFC3339)
		}

		if _, err := tx.ExecContext(ctx, setUserEscrowQuery,
			reg.PublicKey, reg.RecoveryWrappedIdentity, nullableString(reg.RecoveryVerifier), createdAt, c.UserID,
		); err != nil {
			return fmt.Errorf("set user escrow: %w", err)
		}
	}

	if reg.Session != nil {
		if _, err := tx.ExecContext(ctx, insertSessionQuery, insertSessionArgs(*reg.Session)...); err != nil {
			return fmt.Errorf("create session: %w", err)
		}
	}

	return nil
}

// requireNoCredential returns ErrAccountExists if any credential is stored.
func requireNoCredential(ctx context.Context, tx *sql.Tx) error {
	exists, err := hasCredential(ctx, tx)
	if err != nil {
		return err
	}

	if exists {
		return ErrAccountExists
	}

	return nil
}

// hasCredential reports whether any credential is stored.
func hasCredential(ctx context.Context, tx *sql.Tx) (bool, error) {
	var exists bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM webauthn_credentials)`).Scan(&exists); err != nil {
		return false, fmt.Errorf("look for an account: %w", err)
	}

	return exists, nil
}

// requireSameEscrow returns ErrEscrowExists if reg carries an identity and its
// user already has another. Storing the passkey anyway would leave the caller
// with a recovery phrase that opens nothing, and a passkey wrapping the identity
// that was thrown away.
func requireSameEscrow(ctx context.Context, tx *sql.Tx, reg Registration) error {
	if reg.PublicKey == "" && reg.RecoveryWrappedIdentity == "" {
		return nil
	}

	var publicKey, recoveryWrapped sql.NullString

	err := tx.QueryRowContext(ctx,
		`SELECT public_key, recovery_wrapped_identity FROM users WHERE id = ?`, reg.Credential.UserID,
	).Scan(&publicKey, &recoveryWrapped)
	if err != nil {
		return fmt.Errorf("look for an escrowed identity: %w", err)
	}

	if !publicKey.Valid || sameEscrow(reg, publicKey.String, recoveryWrapped.String) {
		return nil
	}

	return ErrEscrowExists
}

// sameEscrow reports whether every identity field reg carries is the recorded one.
func sameEscrow(reg Registration, publicKey, recoveryWrapped string) bool {
	return (reg.PublicKey == "" || reg.PublicKey == publicKey) &&
		(reg.RecoveryWrappedIdentity == "" || reg.RecoveryWrappedIdentity == recoveryWrapped)
}

// ListCredentials returns every registered credential, oldest first. An
// empty result means no admin account exists yet - openspec/changes/
// web-ui/specs/auth/spec.md's "Registering a first passkey" scenario is
// keyed off exactly this.
func (s *Store) ListCredentials(ctx context.Context) ([]Credential, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, public_key, sign_count, aaguid, nickname, created_at, last_used_at, backup_eligible, user_id, wrapped_identity FROM webauthn_credentials ORDER BY created_at, id`)
	if err != nil {
		return nil, fmt.Errorf("list credentials: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var creds []Credential

	for rows.Next() {
		var (
			c               Credential
			lastUsedAt      sql.NullString
			userID          sql.NullString
			wrappedIdentity sql.NullString
		)

		if err := rows.Scan(
			&c.ID, &c.PublicKey, &c.SignCount, &c.AAGUID, &c.Nickname, &c.CreatedAt, &lastUsedAt, &c.BackupEligible,
			&userID, &wrappedIdentity,
		); err != nil {
			return nil, fmt.Errorf("scan credential: %w", err)
		}

		c.LastUsedAt = lastUsedAt.String
		c.UserID = userID.String
		c.WrappedIdentity = wrappedIdentity.String
		creds = append(creds, c)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate credentials: %w", err)
	}

	return creds, nil
}

// RenameCredential updates a credential's nickname. Returns
// ErrCredentialNotFound if no credential exists under id.
func (s *Store) RenameCredential(ctx context.Context, id, nickname string) error {
	result, err := s.execWrite(ctx, `UPDATE webauthn_credentials SET nickname = ? WHERE id = ?`, nickname, id)
	if err != nil {
		return fmt.Errorf("rename credential: %w", err)
	}

	n, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("rename credential: %w", err)
	}

	if n == 0 {
		return ErrCredentialNotFound
	}

	return nil
}

// ErrLastCredential is returned for a delete that would leave the admin account
// with no passkey: nobody could log in, and the next anonymous registration
// would count as a first one (auth/spec.md's "Refusing to delete the last
// credential" scenario).
var ErrLastCredential = errors.New("cannot remove the last remaining passkey")

// DeleteCredential permanently removes a credential. Returns
// ErrCredentialNotFound if no credential exists under id, and
// ErrLastCredential if it is the only one. The delete and the count share a
// transaction, so two deletes at once can't both pass the check.
func (s *Store) DeleteCredential(ctx context.Context, id string) error {
	tx, release, err := s.beginWrite(ctx)
	if err != nil {
		return fmt.Errorf("delete credential: %w", err)
	}
	defer release()
	defer func() { _ = tx.Rollback() }()

	result, err := tx.ExecContext(ctx, `DELETE FROM webauthn_credentials WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("delete credential: %w", err)
	}

	n, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("delete credential: %w", err)
	}

	if n == 0 {
		return ErrCredentialNotFound
	}

	if err := requireACredential(ctx, tx); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit credential delete: %w", err)
	}

	return nil
}

// requireACredential returns ErrLastCredential if no credential is stored.
func requireACredential(ctx context.Context, tx *sql.Tx) error {
	exists, err := hasCredential(ctx, tx)
	if err != nil {
		return err
	}

	if !exists {
		return ErrLastCredential
	}

	return nil
}

// UpdateCredentialUsage records a successful login's new signature counter
// and timestamp - go-webauthn's own clone-detection step compares this
// stored counter against a later assertion's, so it has to be kept current.
func (s *Store) UpdateCredentialUsage(ctx context.Context, id string, signCount uint32, lastUsedAt string) error {
	result, err := s.execWrite(ctx,
		`UPDATE webauthn_credentials SET sign_count = ?, last_used_at = ? WHERE id = ?`,
		signCount, lastUsedAt, id,
	)
	if err != nil {
		return fmt.Errorf("update credential usage: %w", err)
	}

	n, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("update credential usage: %w", err)
	}

	if n == 0 {
		return ErrCredentialNotFound
	}

	return nil
}
