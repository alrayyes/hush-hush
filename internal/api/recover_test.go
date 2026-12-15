package api_test

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const recoverBlob = "wrapped-under-the-old-phrase"

// recoverOwner is an account with an escrowed identity and a recovery verifier,
// and the key that matches it: what the recovery phrase makes in the browser.
type recoverOwner struct {
	mux *http.ServeMux
	key ed25519.PrivateKey
}

func newRecoverOwner(t *testing.T) recoverOwner {
	t.Helper()

	mux, s := newTestMux(t)
	registerCredential(t, mux, nil, "passkey")

	pub, key, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	id, err := s.CurrentUserID(t.Context())
	require.NoError(t, err)
	require.NoError(t, s.SetUserEscrow(t.Context(), id, "age1example", recoverBlob))
	require.NoError(t, s.ReplaceRecoveryPhrase(t.Context(), recoverBlob, base64.StdEncoding.EncodeToString(pub), "2026-01-01T00:00:00Z"))

	return recoverOwner{mux: mux, key: key}
}

func post(mux *http.ServeMux, path string, body any) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	return rec
}

func beginRecovery(t *testing.T, mux *http.ServeMux) hushhush.RecoverBeginResponse {
	t.Helper()

	rec := post(mux, "/auth/recover/begin", nil)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var resp hushhush.RecoverBeginResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))

	return resp
}

// proveMessage is what the verifier signs: the label, the id and the challenge.
func proveMessage(t *testing.T, begin hushhush.RecoverBeginResponse) []byte {
	t.Helper()

	id, err := base64.StdEncoding.DecodeString(begin.ID)
	require.NoError(t, err)

	challenge, err := base64.StdEncoding.DecodeString(begin.Challenge)
	require.NoError(t, err)

	return lengthPrefixed([]byte("recover-prove-v1"), id, challenge)
}

func (o recoverOwner) prove(t *testing.T, begin hushhush.RecoverBeginResponse, key ed25519.PrivateKey) *httptest.ResponseRecorder {
	t.Helper()

	sig := ed25519.Sign(key, proveMessage(t, begin))

	return post(o.mux, "/auth/recover/prove", hushhush.RecoverProveRequest{
		ID: begin.ID, Signature: base64.StdEncoding.EncodeToString(sig),
	})
}

func TestRecoverBeginNeedsNoAccount(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	assert.Equal(t, http.StatusOK, post(mux, "/auth/recover/begin", nil).Code)
}

func TestRecoverBeginIssuesADifferentIDEachTime(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	first := beginRecovery(t, mux)
	second := beginRecovery(t, mux)

	assert.NotEqual(t, first.ID, second.ID)
}

func TestProveWithTheRightKeySucceeds(t *testing.T) {
	t.Parallel()

	o := newRecoverOwner(t)

	assert.Equal(t, http.StatusOK, o.prove(t, beginRecovery(t, o.mux), o.key).Code)
}

func TestProveReturnsTheWrappedIdentity(t *testing.T) {
	t.Parallel()

	o := newRecoverOwner(t)

	var resp hushhush.RecoverProveResponse
	require.NoError(t, json.Unmarshal(o.prove(t, beginRecovery(t, o.mux), o.key).Body.Bytes(), &resp))

	assert.Equal(t, recoverBlob, resp.RecoveryWrappedIdentity)
}

func TestProveReturnsOptionsForANewPasskey(t *testing.T) {
	t.Parallel()

	o := newRecoverOwner(t)

	var resp hushhush.RecoverProveResponse
	require.NoError(t, json.Unmarshal(o.prove(t, beginRecovery(t, o.mux), o.key).Body.Bytes(), &resp))

	assert.Contains(t, string(resp.Options), "publicKey")
}

func TestProveSetsAScopedStrictCookie(t *testing.T) {
	t.Parallel()

	o := newRecoverOwner(t)
	cookie := cookieFrom(t, o.prove(t, beginRecovery(t, o.mux), o.key), "recovery_ceremony")

	assert.Equal(t, "/auth/recover/complete", cookie.Path)
	assert.True(t, cookie.HttpOnly && cookie.Secure)
	assert.Equal(t, http.SameSiteStrictMode, cookie.SameSite)
}

func TestProveWithAnotherKeyIsRefused(t *testing.T) {
	t.Parallel()

	o := newRecoverOwner(t)
	_, other, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	assert.Equal(t, http.StatusUnauthorized, o.prove(t, beginRecovery(t, o.mux), other).Code)
}

func TestProveWithATamperedIDIsRefused(t *testing.T) {
	t.Parallel()

	o := newRecoverOwner(t)
	begin := beginRecovery(t, o.mux)
	raw, err := base64.StdEncoding.DecodeString(begin.ID)
	require.NoError(t, err)

	raw[10] ^= 1
	begin.ID = base64.StdEncoding.EncodeToString(raw)

	assert.Equal(t, http.StatusUnauthorized, o.prove(t, begin, o.key).Code)
}

func TestProveCannotReuseAnID(t *testing.T) {
	t.Parallel()

	o := newRecoverOwner(t)
	begin := beginRecovery(t, o.mux)
	require.Equal(t, http.StatusOK, o.prove(t, begin, o.key).Code)

	assert.Equal(t, http.StatusUnauthorized, o.prove(t, begin, o.key).Code)
}

func TestProveWithNoAccountAnswersTheSameAsAWrongKey(t *testing.T) {
	t.Parallel()

	empty, _ := newTestMux(t)
	o := newRecoverOwner(t)
	_, other, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	noAccount := recoverOwner{mux: empty, key: other}.prove(t, beginRecovery(t, empty), other)
	wrongKey := o.prove(t, beginRecovery(t, o.mux), other)

	assert.JSONEq(t, wrongKey.Body.String(), noAccount.Body.String())
}

func TestProveWithNoVerifierIsRefused(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	registerCredential(t, mux, nil, "passkey")
	id, err := s.CurrentUserID(t.Context())
	require.NoError(t, err)
	require.NoError(t, s.SetUserEscrow(t.Context(), id, "age1example", recoverBlob))

	_, key, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)

	assert.Equal(t, http.StatusUnauthorized, recoverOwner{mux: mux, key: key}.prove(t, beginRecovery(t, mux), key).Code)
}
