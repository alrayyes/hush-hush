package api_test

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/descope/virtualwebauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	newRecoverBlob     = "wrapped-under-the-new-phrase"
	newPasskeyWrapping = "wrapped-under-the-new-passkey"
)

// recoverRun is a recovery that has proved the old phrase and holds a new
// passkey, a new phrase's key, and the cookie the complete call needs.
type recoverRun struct {
	owner       recoverOwner
	ceremony    hushhush.RecoverProveResponse
	cookie      *http.Cookie
	attestation string
	newKey      ed25519.PrivateKey
	newVerifier string
}

func startRecoverRun(t *testing.T) recoverRun {
	t.Helper()

	o := newRecoverOwner(t)
	proved := o.prove(t, beginRecovery(t, o.mux), o.key)
	require.Equal(t, http.StatusOK, proved.Code, proved.Body.String())

	var ceremony hushhush.RecoverProveResponse
	require.NoError(t, json.Unmarshal(proved.Body.Bytes(), &ceremony))

	options, err := virtualwebauthn.ParseAttestationOptions(string(ceremony.Options))
	require.NoError(t, err)

	authenticator := virtualwebauthn.NewAuthenticator()
	credential := virtualwebauthn.NewCredential(virtualwebauthn.KeyTypeEC2)
	attestation := virtualwebauthn.CreateAttestationResponse(testRelyingParty(), authenticator, credential, *options)

	pub, key, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	return recoverRun{
		owner: o, ceremony: ceremony, cookie: cookieFrom(t, proved, "recovery_ceremony"),
		attestation: attestation, newKey: key, newVerifier: base64.StdEncoding.EncodeToString(pub),
	}
}

// request builds the complete call's body, signed the way the browser signs it.
func (r recoverRun) request(t *testing.T) hushhush.RecoverCompleteRequest {
	t.Helper()

	req := hushhush.RecoverCompleteRequest{
		CeremonyID: r.ceremony.CeremonyID, Credential: json.RawMessage(r.attestation), Nickname: "new passkey",
		WrappedIdentity: newPasskeyWrapping, RecoveryWrappedIdentity: newRecoverBlob, RecoveryVerifier: r.newVerifier,
	}

	return r.sign(req, r.owner.key, r.newKey)
}

// sign sets both signatures over req's fields and its ceremony id.
func (r recoverRun) sign(req hushhush.RecoverCompleteRequest, oldKey, newKey ed25519.PrivateKey) hushhush.RecoverCompleteRequest {
	fields := sha256.Sum256(lengthPrefixed(
		[]byte(req.WrappedIdentity), []byte(req.RecoveryWrappedIdentity), []byte(req.RecoveryVerifier),
	))
	id := []byte(req.CeremonyID)

	req.OldSignature = base64.StdEncoding.EncodeToString(
		ed25519.Sign(oldKey, lengthPrefixed([]byte("recover-complete-v1"), id, fields[:])))
	req.NewSignature = base64.StdEncoding.EncodeToString(
		ed25519.Sign(newKey, lengthPrefixed([]byte("recover-complete-new-v1"), id, fields[:])))

	return req
}

func (r recoverRun) complete(t *testing.T, req hushhush.RecoverCompleteRequest, cookie *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()

	raw, err := json.Marshal(req)
	require.NoError(t, err)

	httpReq := httptest.NewRequest(http.MethodPost, "/auth/recover/complete", bytes.NewReader(raw))
	httpReq.Header.Set("Content-Type", "application/json")

	if cookie != nil {
		httpReq.AddCookie(cookie)
	}

	rec := httptest.NewRecorder()
	r.owner.mux.ServeHTTP(rec, httpReq)

	return rec
}

func (r recoverRun) finish(t *testing.T) *httptest.ResponseRecorder {
	t.Helper()

	return r.complete(t, r.request(t), r.cookie)
}

func TestCompleteWithBothSignaturesSucceeds(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)

	assert.Equal(t, http.StatusOK, r.finish(t).Code)
}

func TestCompleteSignsTheOwnerIn(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	session := cookieFrom(t, r.finish(t), "session")

	_, err := r.owner.store.GetSession(t.Context(), session.Value)

	assert.NoError(t, err)
}

func TestCompleteSessionIsNotFreshEnoughToAddAPasskey(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	session := cookieFrom(t, r.finish(t), "session")

	begin := httptest.NewRequest(http.MethodPost, "/auth/register/begin", nil)
	begin.AddCookie(session)

	rec := httptest.NewRecorder()
	r.owner.mux.ServeHTTP(rec, begin)

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
}

func TestCompleteKeepsOnlyTheNewPasskey(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	r.finish(t)

	creds, err := r.owner.store.ListCredentials(t.Context())
	require.NoError(t, err)

	assert.Len(t, creds, 1)
}

func TestCompleteStoresTheNewPasskeyWrapping(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	r.finish(t)

	creds, err := r.owner.store.ListCredentials(t.Context())
	require.NoError(t, err)
	require.Len(t, creds, 1)

	assert.Equal(t, newPasskeyWrapping, creds[0].WrappedIdentity)
}

func TestCompleteStoresTheNewVerifier(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	r.finish(t)

	verifier, _, err := r.owner.store.CurrentUserRecovery(t.Context())
	require.NoError(t, err)

	assert.Equal(t, r.newVerifier, verifier)
}

func TestCompleteStoresTheNewRecoveryBlob(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	r.finish(t)

	_, blob, err := r.owner.store.CurrentUserRecovery(t.Context())
	require.NoError(t, err)

	assert.Equal(t, newRecoverBlob, blob)
}

func TestCompleteClearsTheCeremonyCookie(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)

	assert.Equal(t, -1, cookieFrom(t, r.finish(t), "recovery_ceremony").MaxAge)
}

func TestCompleteWithoutTheCookieIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, r.request(t), nil).Code)
}

func TestCompleteWithAnotherCookieValueIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	other := &http.Cookie{
		Name: r.cookie.Name, Value: "not-the-secret", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode,
	}

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, r.request(t), other).Code)
}

func TestCompleteWithAnotherCeremonyIDIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	req := r.request(t)
	req.CeremonyID = "0000000000000000"

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, r.sign(req, r.owner.key, r.newKey), r.cookie).Code)
}

func TestCompleteSignedByAnotherOldKeyIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	_, other, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, r.sign(r.request(t), other, r.newKey), r.cookie).Code)
}

func TestCompleteSignedByAnotherNewKeyIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	_, other, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, r.sign(r.request(t), r.owner.key, other), r.cookie).Code)
}

func TestCompleteWithTheOldKeySigningBothIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, r.sign(r.request(t), r.owner.key, r.owner.key), r.cookie).Code)
}

func TestCompleteWithAFieldChangedAfterSigningIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	req := r.request(t)
	req.RecoveryWrappedIdentity = "something-else"

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, req, r.cookie).Code)
}

func TestARefusedCompleteChangesNothing(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	req := r.request(t)
	req.RecoveryWrappedIdentity = "something-else"
	r.complete(t, req, r.cookie)

	_, blob, err := r.owner.store.CurrentUserRecovery(t.Context())
	require.NoError(t, err)

	assert.Equal(t, recoverBlob, blob)
}

func TestCompleteWithAnEmptyNewPhraseIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	req := r.request(t)
	req.RecoveryWrappedIdentity = ""

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, r.sign(req, r.owner.key, r.newKey), r.cookie).Code)
}

func TestCompleteWithAnAttestationForAnotherCeremonyIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	other := startRecoverRun(t)
	req := r.request(t)
	req.Credential = json.RawMessage(other.attestation)

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, req, r.cookie).Code)
}

func TestCompleteWithASignatureMadeForAnotherCeremonyIDIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	req := r.request(t)
	req.CeremonyID = "0000000000000000"
	req = r.sign(req, r.owner.key, r.newKey)
	req.CeremonyID = r.ceremony.CeremonyID

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, req, r.cookie).Code)
}

func TestCompleteWithAMalformedNewVerifierIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	req := r.request(t)
	req.RecoveryVerifier = "not a key"

	assert.Equal(t, http.StatusUnauthorized, r.complete(t, r.sign(req, r.owner.key, r.newKey), r.cookie).Code)
}

func TestCompleteAfterThePhraseWasReplacedIsRefused(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	require.NoError(t, r.owner.store.ReplaceRecoveryPhrase(t.Context(), "replacement", "replacement-verifier", "2026-03-01T00:00:00Z"))

	assert.Equal(t, http.StatusUnauthorized, r.finish(t).Code)
}

func TestCompleteCannotRunTwice(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	r.finish(t)

	assert.Equal(t, http.StatusUnauthorized, r.finish(t).Code)
}

func TestCompleteEndsTheOldSessions(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	old := store.Session{ID: "old-session", CSRFToken: "c", CreatedAt: "2026-01-01T00:00:00Z", ExpiresAt: "2099-01-01T00:00:00Z"}
	require.NoError(t, r.owner.store.CreateSession(t.Context(), old))
	r.finish(t)

	_, err := r.owner.store.GetSession(t.Context(), old.ID)

	assert.ErrorIs(t, err, store.ErrSessionNotFound)
}

func TestCompleteWritesOneRecoveryUsedAuditEntry(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	r.finish(t)

	entries, err := r.owner.store.QueryAuditLog(t.Context(), store.AuditLogFilter{Caller: "recovery phrase"})
	require.NoError(t, err)

	assert.Len(t, entries, 1)
}

func TestIdentityReportsWhenThePhraseWasUsed(t *testing.T) {
	t.Parallel()

	r := startRecoverRun(t)
	session := cookieFrom(t, r.finish(t), "session")

	req := httptest.NewRequest(http.MethodGet, "/auth/identity", nil)
	req.AddCookie(session)

	rec := httptest.NewRecorder()
	r.owner.mux.ServeHTTP(rec, req)

	var identity hushhush.OwnerIdentity
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &identity))

	assert.NotEmpty(t, identity.LastRecoveryAt)
}
