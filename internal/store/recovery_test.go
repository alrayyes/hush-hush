package store_test

import (
	"testing"
	"time"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func recoveryCeremony(id, nonce string, ttl time.Duration) store.RecoveryCeremony {
	now := time.Now().UTC()

	return store.RecoveryCeremony{
		ID: id, SecretHash: "hash", BeginNonce: nonce, Data: []byte("session"),
		CreatedAt: now.Format(time.RFC3339), ExpiresAt: now.Add(ttl).Format(time.RFC3339),
	}
}

func TestSaveRecoveryCeremonyRefusesABeginNonceUsedBefore(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	require.NoError(t, s.SaveRecoveryCeremony(t.Context(), recoveryCeremony("a", "nonce", time.Minute)))

	err := s.SaveRecoveryCeremony(t.Context(), recoveryCeremony("b", "nonce", time.Minute))

	assert.ErrorIs(t, err, store.ErrRecoveryNonceUsed)
}

func TestSaveRecoveryCeremonyAcceptsADifferentNonce(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	require.NoError(t, s.SaveRecoveryCeremony(t.Context(), recoveryCeremony("a", "one", time.Minute)))

	assert.NoError(t, s.SaveRecoveryCeremony(t.Context(), recoveryCeremony("b", "two", time.Minute)))
}

func TestSaveRecoveryCeremonySweepsExpiredRows(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	require.NoError(t, s.SaveRecoveryCeremony(t.Context(), recoveryCeremony("old", "nonce", -time.Minute)))

	assert.NoError(t, s.SaveRecoveryCeremony(t.Context(), recoveryCeremony("new", "nonce", time.Minute)))
}

func TestCurrentUserRecoveryIsEmptyWithNoPhrase(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	verifier, wrapped, err := s.CurrentUserRecovery(t.Context())
	require.NoError(t, err)

	assert.Empty(t, verifier+wrapped)
}
