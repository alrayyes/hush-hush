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

// recoveryAccount stores an owner with an old passkey, a session and a proven
// ceremony, and returns what CompleteRecovery needs.
func recoveryAccount(t *testing.T) (*store.Store, store.RecoveryCompletion) {
	t.Helper()

	ctx := t.Context()
	s := openTestStore(t)
	userID, err := s.CurrentUserID(ctx)
	require.NoError(t, err)
	require.NoError(t, s.SetUserEscrow(ctx, userID, "age1example", "old-blob"))
	require.NoError(t, s.ReplaceRecoveryPhrase(ctx, "old-blob", "old-verifier", "2026-01-01T00:00:00Z"))
	require.NoError(t, s.CreateCredential(ctx, store.Credential{
		ID: "old-passkey", PublicKey: []byte("k"), Nickname: "old", CreatedAt: "2026-01-01T00:00:00Z", UserID: userID,
	}))
	require.NoError(t, s.CreateSession(ctx, store.Session{
		ID: "old-session", CSRFToken: "c", CreatedAt: "2026-01-01T00:00:00Z", ExpiresAt: "2999-01-01T00:00:00Z",
	}))
	require.NoError(t, s.SaveRecoveryCeremony(ctx, recoveryCeremony("ceremony", "nonce", time.Minute)))
	require.NoError(t, s.SaveRecoveryCeremony(ctx, recoveryCeremony("other", "nonce2", time.Minute)))

	return s, store.RecoveryCompletion{
		CeremonyID: "ceremony",
		Credential: store.Credential{
			ID: "new-passkey", PublicKey: []byte("n"), Nickname: "new", CreatedAt: "2026-02-01T00:00:00Z", UserID: userID,
		},
		RecoveryBlob: "new-blob", RecoveryVerifier: "new-verifier",
		Session: store.Session{
			ID: "new-session", CSRFToken: "c2", CreatedAt: "2026-02-01T00:00:00Z", ExpiresAt: "2999-01-01T00:00:00Z",
		},
		IP: "192.0.2.1",
	}
}

func TestCompleteRecoveryKeepsOnlyTheNewPasskey(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	creds, err := s.ListCredentials(t.Context())
	require.NoError(t, err)
	require.Len(t, creds, 1)

	assert.Equal(t, "new-passkey", creds[0].ID)
}

func TestCompleteRecoveryEndsEveryOldSession(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	_, err := s.GetSession(t.Context(), "old-session")

	assert.ErrorIs(t, err, store.ErrSessionNotFound)
}

func TestCompleteRecoveryStartsTheNewSession(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	_, err := s.GetSession(t.Context(), "new-session")

	assert.NoError(t, err)
}

func TestCompleteRecoveryStoresTheNewPhrase(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	verifier, blob, err := s.CurrentUserRecovery(t.Context())
	require.NoError(t, err)

	assert.Equal(t, "new-verifier|new-blob", verifier+"|"+blob)
}

func TestCompleteRecoveryRecordsWhenThePhraseWasUsed(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	usedAt, err := s.CurrentUserLastRecoveryAt(t.Context())
	require.NoError(t, err)

	assert.NotEmpty(t, usedAt)
}

func TestCompleteRecoveryWritesAnAuditEntry(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	entries, err := s.QueryAuditLog(t.Context(), store.AuditLogFilter{})
	require.NoError(t, err)
	require.Len(t, entries, 1)

	assert.Equal(t, store.AuditActionRecoveryUsed, entries[0].Action)
}

func TestCompleteRecoveryDropsEveryOtherCeremony(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	c.CeremonyID = "other"

	assert.ErrorIs(t, s.CompleteRecovery(t.Context(), c), store.ErrRecoveryCeremonyNotFound)
}

func TestCompleteRecoveryConsumesTheCeremony(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	assert.ErrorIs(t, s.CompleteRecovery(t.Context(), c), store.ErrRecoveryCeremonyNotFound)
}

func TestCompleteRecoveryRefusesAnExpiredCeremony(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.SaveRecoveryCeremony(t.Context(), recoveryCeremony("late", "late-nonce", -time.Second)))
	c.CeremonyID = "late"

	assert.ErrorIs(t, s.CompleteRecovery(t.Context(), c), store.ErrRecoveryCeremonyNotFound)
}

func TestCompleteRecoveryRefusesAnEmptyBlobAndKeepsTheOldPasskey(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	c.RecoveryBlob = ""

	require.ErrorIs(t, s.CompleteRecovery(t.Context(), c), store.ErrRecoveryMaterialMissing)

	creds, err := s.ListCredentials(t.Context())
	require.NoError(t, err)
	require.Len(t, creds, 1)

	assert.Equal(t, "old-passkey", creds[0].ID)
}

func TestACompletedCeremonysBeginNonceStaysSpent(t *testing.T) {
	t.Parallel()

	s, c := recoveryAccount(t)
	require.NoError(t, s.CompleteRecovery(t.Context(), c))

	err := s.SaveRecoveryCeremony(t.Context(), recoveryCeremony("again", "nonce", time.Minute))

	assert.ErrorIs(t, err, store.ErrRecoveryNonceUsed)
}

func TestRecoveryCeremonyIsFoundByItsID(t *testing.T) {
	t.Parallel()

	s, _ := recoveryAccount(t)
	got, err := s.RecoveryCeremony(t.Context(), "ceremony")
	require.NoError(t, err)

	assert.Equal(t, "hash", got.SecretHash)
}
