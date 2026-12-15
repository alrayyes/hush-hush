package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ErrTokenNotExtendable is returned when a token exists but can't have its
// expiry moved: it's revoked, already expired, or the new expiry wouldn't be
// later than the current one.
var ErrTokenNotExtendable = errors.New("token can't be extended")

// extendGrace is how far past the limit a request may land and still be
// capped to the limit instead of refused, so "one year" typed as 365 days
// from a few hours late still works.
const extendGrace = 24 * time.Hour

// PastLimitError is returned when the requested expiry is more than a day
// past the token's limit. Limit is the latest expiry the token may have.
type PastLimitError struct{ Limit time.Time }

func (e *PastLimitError) Error() string {
	return "requested expiry is past the token's limit of " + e.Limit.Format(time.RFC3339)
}

// ExtendWriteToken moves the expiry of the write token under id to ttl from
// now, keeping its secret. maxLife is the longest a secret may live,
// counted from secret_issued_at.
func (s *Store) ExtendWriteToken(ctx context.Context, id string, ttl, maxLife time.Duration) (WriteToken, error) {
	if err := s.extend(ctx, "write_tokens", id, ttl, maxLife); err != nil {
		return WriteToken{}, err
	}

	var (
		wt    WriteToken
		owner sql.NullString
	)

	if err := s.db.QueryRowContext(ctx,
		`SELECT id, description, owner, created_at, expires_at, secret_issued_at FROM write_tokens WHERE id = ?`, id,
	).Scan(&wt.ID, &wt.Description, &owner, &wt.CreatedAt, &wt.ExpiresAt, &wt.SecretIssuedAt); err != nil {
		return WriteToken{}, fmt.Errorf("extend write token: %w", err)
	}

	wt.Owner = owner.String

	return wt, nil
}

// ExtendConsumerToken is ExtendWriteToken for a consumer token.
func (s *Store) ExtendConsumerToken(ctx context.Context, id string, ttl, maxLife time.Duration) (ConsumerToken, error) {
	if err := s.extend(ctx, "consumer_tokens", id, ttl, maxLife); err != nil {
		return ConsumerToken{}, err
	}

	var ct ConsumerToken

	if err := s.db.QueryRowContext(ctx,
		`SELECT id, consumer, description, created_at, expires_at, secret_issued_at FROM consumer_tokens WHERE id = ?`, id,
	).Scan(&ct.ID, &ct.Consumer, &ct.Description, &ct.CreatedAt, &ct.ExpiresAt, &ct.SecretIssuedAt); err != nil {
		return ConsumerToken{}, fmt.Errorf("extend consumer token: %w", err)
	}

	return ct, nil
}

// extend is the one place the extension rules live. table is one of this
// package's own two token tables, never caller input.
func (s *Store) extend(ctx context.Context, table, id string, ttl, maxLife time.Duration) error {
	now := time.Now().UTC()

	// The read and the UPDATE below aren't one transaction. A rotate in
	// between leaves a target worked out from the older, earlier limit, so
	// it can only come out lower than the new limit allows, never higher.
	target, err := s.extendTarget(ctx, table, id, now, ttl, maxLife)
	if err != nil {
		return err
	}

	// Conditional, so a revoke that lands in between wins.
	result, err := s.execWrite(ctx,
		`UPDATE `+table+` SET expires_at = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND expires_at < ?`,
		target.Format(time.RFC3339), id, now.Format(time.RFC3339), target.Format(time.RFC3339),
	)
	if err != nil {
		return fmt.Errorf("extend token: %w", err)
	}

	n, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("extend token: %w", err)
	}

	if n == 0 {
		return ErrTokenNotExtendable
	}

	return nil
}

// extendTarget reads the token and works out its new expiry: ttl from now,
// capped to the limit when within the grace, refused past it.
func (s *Store) extendTarget(ctx context.Context, table, id string, now time.Time, ttl, maxLife time.Duration) (time.Time, error) {
	var (
		expiresAt, issuedAt string
		revokedAt           sql.NullString
	)

	err := s.db.QueryRowContext(ctx,
		`SELECT expires_at, revoked_at, secret_issued_at FROM `+table+` WHERE id = ?`, id,
	).Scan(&expiresAt, &revokedAt, &issuedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, ErrTokenNotFound
	}

	if err != nil {
		return time.Time{}, fmt.Errorf("extend token: %w", err)
	}

	current, err := time.Parse(time.RFC3339, expiresAt)
	if err != nil {
		return time.Time{}, fmt.Errorf("parse token expiry: %w", err)
	}

	issued, err := time.Parse(time.RFC3339, issuedAt)
	if err != nil {
		return time.Time{}, fmt.Errorf("parse token secret_issued_at: %w", err)
	}

	if revokedAt.Valid || !current.After(now) {
		return time.Time{}, ErrTokenNotExtendable
	}

	limit := issued.Add(maxLife)
	target := now.Add(ttl)

	if target.After(limit) {
		if target.Sub(limit) > extendGrace {
			return time.Time{}, &PastLimitError{Limit: limit}
		}

		target = limit
	}

	// Compare at the stored precision, or a sub-second gain reads as one.
	target = target.Truncate(time.Second)
	if !target.After(current) {
		return time.Time{}, ErrTokenNotExtendable
	}

	return target, nil
}
