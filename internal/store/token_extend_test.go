package store_test

import (
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/require"
)

const yearLife = 365 * 24 * time.Hour

// issuedAgo moves a token's secret_issued_at back, so a test can put the
// limit anywhere without waiting for it.
func issuedAgo(t *testing.T, s *store.Store, table, id string, ago time.Duration) {
	t.Helper()

	_, err := s.DB().ExecContext(t.Context(),
		`UPDATE `+table+` SET secret_issued_at = ? WHERE id = ?`,
		time.Now().UTC().Add(-ago).Format(time.RFC3339), id)
	require.NoError(t, err)
}

func TestExtendWriteTokenCountsTheTTLFromNow(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", 50*24*time.Hour, "")
	require.NoError(t, err)

	extended, err := s.ExtendWriteToken(t.Context(), wt.ID, 140*24*time.Hour, yearLife)
	require.NoError(t, err)

	expiresAt, err := time.Parse(time.RFC3339, extended.ExpiresAt)
	require.NoError(t, err)
	require.WithinDuration(t, time.Now().Add(140*24*time.Hour), expiresAt, time.Minute)
}

func TestExtendWriteTokenKeepsTheSecret(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, secret, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)

	_, err = s.ExtendWriteToken(t.Context(), wt.ID, 48*time.Hour, yearLife)
	require.NoError(t, err)

	valid, err := s.ValidateWriteToken(t.Context(), secret)
	require.NoError(t, err)
	require.True(t, valid)
}

func TestExtendWriteTokenCapsAtTheLimitWithinADay(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)
	issuedAgo(t, s, "write_tokens", wt.ID, yearLife-10*24*time.Hour) // 10 days to the limit

	extended, err := s.ExtendWriteToken(t.Context(), wt.ID, 10*24*time.Hour+12*time.Hour, yearLife)
	require.NoError(t, err)

	expiresAt, err := time.Parse(time.RFC3339, extended.ExpiresAt)
	require.NoError(t, err)
	require.WithinDuration(t, time.Now().Add(10*24*time.Hour), expiresAt, time.Minute)
}

func TestExtendWriteTokenRefusesMoreThanADayPastTheLimit(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)
	issuedAgo(t, s, "write_tokens", wt.ID, yearLife-10*24*time.Hour)

	_, err = s.ExtendWriteToken(t.Context(), wt.ID, 12*24*time.Hour, yearLife)

	var past *store.PastLimitError
	require.True(t, errors.As(err, &past))
	require.WithinDuration(t, time.Now().Add(10*24*time.Hour), past.Limit, time.Minute)
}

func TestExtendWriteTokenRefusesAnUnknownID(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)

	_, err := s.ExtendWriteToken(t.Context(), "nope", time.Hour, yearLife)
	require.ErrorIs(t, err, store.ErrTokenNotFound)
}

func TestExtendWriteTokenRefusesARevokedToken(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)
	require.NoError(t, s.RevokeWriteToken(t.Context(), wt.ID))

	_, err = s.ExtendWriteToken(t.Context(), wt.ID, 48*time.Hour, yearLife)
	require.ErrorIs(t, err, store.ErrTokenNotExtendable)
}

func TestExtendWriteTokenRefusesAnExpiredToken(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", -time.Hour, "")
	require.NoError(t, err)

	_, err = s.ExtendWriteToken(t.Context(), wt.ID, 48*time.Hour, yearLife)
	require.ErrorIs(t, err, store.ErrTokenNotExtendable)
}

func TestExtendWriteTokenRefusesAnExpiryNotLaterThanTheCurrentOne(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", 48*time.Hour, "")
	require.NoError(t, err)

	_, err = s.ExtendWriteToken(t.Context(), wt.ID, 24*time.Hour, yearLife)
	require.ErrorIs(t, err, store.ErrTokenNotExtendable)
}

func TestExtendWriteTokenOnATokenAtItsLimitIsNotExtendable(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", 10*24*time.Hour, "")
	require.NoError(t, err)
	issuedAgo(t, s, "write_tokens", wt.ID, yearLife-10*24*time.Hour)
	_, err = s.DB().ExecContext(t.Context(), `UPDATE write_tokens SET expires_at = ? WHERE id = ?`,
		time.Now().UTC().Add(10*24*time.Hour).Format(time.RFC3339), wt.ID)
	require.NoError(t, err)

	_, err = s.ExtendWriteToken(t.Context(), wt.ID, 10*24*time.Hour+time.Hour, yearLife)
	require.ErrorIs(t, err, store.ErrTokenNotExtendable)
}

func TestRotateWriteTokenRestartsTheLimit(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)
	issuedAgo(t, s, "write_tokens", wt.ID, 100*24*time.Hour)

	_, _, err = s.RotateWriteToken(t.Context(), wt.ID, time.Hour)
	require.NoError(t, err)

	tokens, err := s.ListWriteTokens(t.Context())
	require.NoError(t, err)

	issued, err := time.Parse(time.RFC3339, tokens[0].SecretIssuedAt)
	require.NoError(t, err)
	require.WithinDuration(t, time.Now(), issued, time.Minute)
}

func TestListWriteTokensReportsWhenTheSecretWasIssued(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	_, _, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)

	tokens, err := s.ListWriteTokens(t.Context())
	require.NoError(t, err)
	require.NotEmpty(t, tokens[0].SecretIssuedAt)
}

func TestExtendConsumerTokenCountsTheTTLFromNow(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	ct, _, err := s.CreateConsumerToken(t.Context(), "app", "a", 50*24*time.Hour)
	require.NoError(t, err)

	extended, err := s.ExtendConsumerToken(t.Context(), ct.ID, 140*24*time.Hour, yearLife)
	require.NoError(t, err)

	expiresAt, err := time.Parse(time.RFC3339, extended.ExpiresAt)
	require.NoError(t, err)
	require.WithinDuration(t, time.Now().Add(140*24*time.Hour), expiresAt, time.Minute)
}

func TestExtendConsumerTokenRefusesMoreThanADayPastTheLimit(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	ct, _, err := s.CreateConsumerToken(t.Context(), "app", "a", time.Hour)
	require.NoError(t, err)
	issuedAgo(t, s, "consumer_tokens", ct.ID, yearLife-10*24*time.Hour)

	_, err = s.ExtendConsumerToken(t.Context(), ct.ID, 12*24*time.Hour, yearLife)

	var past *store.PastLimitError
	require.True(t, errors.As(err, &past))
}

func TestExtendConsumerTokenRefusesARevokedToken(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	ct, _, err := s.CreateConsumerToken(t.Context(), "app", "a", time.Hour)
	require.NoError(t, err)
	require.NoError(t, s.RevokeConsumerToken(t.Context(), ct.ID))

	_, err = s.ExtendConsumerToken(t.Context(), ct.ID, 48*time.Hour, yearLife)
	require.ErrorIs(t, err, store.ErrTokenNotExtendable)
}

func legacyTokenDB(t *testing.T) string {
	t.Helper()

	path := t.TempDir() + "/hush-hush.db"

	legacy, err := sql.Open("sqlite", path)
	require.NoError(t, err)

	_, err = legacy.Exec(`
		CREATE TABLE write_tokens (
			id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, description TEXT NOT NULL,
			created_at TEXT NOT NULL, expires_at TEXT NOT NULL, owner TEXT, revoked_at TEXT, last_used_at TEXT);
		INSERT INTO write_tokens (id, token_hash, description, created_at, expires_at)
			VALUES ('old', 'h1', 'old token', '2024-01-01T00:00:00Z', '2030-01-01T00:00:00Z');
		CREATE TABLE consumer_tokens (
			id TEXT PRIMARY KEY, consumer TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, description TEXT NOT NULL,
			created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, last_used_at TEXT);
		INSERT INTO consumer_tokens (id, consumer, token_hash, description, created_at, expires_at)
			VALUES ('oldc', 'app', 'h2', 'old consumer token', '2024-01-01T00:00:00Z', '2030-01-01T00:00:00Z');
	`)
	require.NoError(t, err)
	require.NoError(t, legacy.Close())

	return path
}

func issuedAt(t *testing.T, s *store.Store, table, id string) time.Time {
	t.Helper()

	var raw string
	require.NoError(t, s.DB().QueryRow(`SELECT secret_issued_at FROM `+table+` WHERE id = ?`, id).Scan(&raw))

	parsed, err := time.Parse(time.RFC3339, raw)
	require.NoError(t, err)

	return parsed
}

func TestOpenBackfillsSecretIssuedAtWithTheUpgradeTime(t *testing.T) {
	t.Parallel()

	s, err := store.Open(legacyTokenDB(t))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })

	require.WithinDuration(t, time.Now(), issuedAt(t, s, "write_tokens", "old"), time.Minute)
	require.WithinDuration(t, time.Now(), issuedAt(t, s, "consumer_tokens", "oldc"), time.Minute)
}

func TestOpenTwiceKeepsTheBackfilledSecretIssuedAt(t *testing.T) {
	t.Parallel()

	path := legacyTokenDB(t)

	first, err := store.Open(path)
	require.NoError(t, err)
	_, err = first.DB().Exec(`UPDATE write_tokens SET secret_issued_at = '2026-01-01T00:00:00Z' WHERE id = 'old'`)
	require.NoError(t, err)
	require.NoError(t, first.Close())

	second, err := store.Open(path)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, second.Close()) })

	require.Equal(t, 2026, issuedAt(t, second, "write_tokens", "old").Year())
}
