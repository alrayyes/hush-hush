package api_test

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"filippo.io/age"
	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/descope/virtualwebauthn"
	"github.com/stretchr/testify/require"
)

const (
	existingPublicKey = "age1exampleexampleexample"
	existingBlob      = "old-recovery-blob"
	replacementBlob   = "new-recovery-blob"
)

// phraseOwner is a signed-in owner whose account already has an escrowed
// identity and a recovery blob, and a passkey that can assert again.
type phraseOwner struct {
	mux           *http.ServeMux
	store         *store.Store
	authenticator virtualwebauthn.Authenticator
	credential    virtualwebauthn.Credential
	session, csrf *http.Cookie
}

func newPhraseOwner(t *testing.T) phraseOwner {
	t.Helper()

	mux, s := newTestMux(t)
	authenticator, credential, rec := registerCredential(t, mux, nil, "passkey")
	id, err := s.CurrentUserID(t.Context())
	require.NoError(t, err)
	require.NoError(t, s.SetUserEscrow(t.Context(), id, existingPublicKey, existingBlob))

	credential.Counter = 1

	return phraseOwner{
		mux: mux, store: s, authenticator: authenticator, credential: credential,
		session: cookieFrom(t, rec, "session"), csrf: cookieFrom(t, rec, "csrf_token"),
	}
}

func (o phraseOwner) do(method, path, body string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewReader([]byte(body)))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(o.session)
	req.Header.Set("X-CSRF-Token", o.csrf.Value)

	for _, c := range cookies {
		req.AddCookie(c)
	}

	rec := httptest.NewRecorder()
	o.mux.ServeHTTP(rec, req)

	return rec
}

func replaceMessage(nonce []byte, blob string) []byte {
	return replaceMessageFor(nonce, "", "", blob)
}

func replaceMessageFor(nonce []byte, publicKey, wrapped, blob string) []byte {
	fields := sha256.Sum256(lengthPrefixed([]byte(publicKey), []byte(wrapped), []byte(blob)))

	return lengthPrefixed([]byte("phrase-replace-v1"), nonce, fields[:])
}

// beginReplace starts a replacement with a new verifier key and returns the
// ceremony cookie, the nonce and the assertion the passkey makes.
func (o phraseOwner) beginReplace(t *testing.T, verifier string) (*httptest.ResponseRecorder, []byte, string) {
	t.Helper()

	rec := o.do(http.MethodPost, "/auth/recovery-phrase/begin", `{"recovery_verifier":"`+verifier+`"}`)
	if rec.Code != http.StatusOK {
		return rec, nil, ""
	}

	var begun struct {
		Nonce   string          `json:"nonce"`
		Options json.RawMessage `json:"options"`
	}

	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &begun))

	nonce, err := base64.StdEncoding.DecodeString(begun.Nonce)
	require.NoError(t, err)

	options, err := virtualwebauthn.ParseAssertionOptions(string(begun.Options))
	require.NoError(t, err)

	return rec, nonce, virtualwebauthn.CreateAssertionResponse(testRelyingParty(), o.authenticator, o.credential, *options)
}

// replacePhrase runs begin and PUT, with sign choosing what the new verifier
// signs from the nonce.
func (o phraseOwner) replacePhrase(t *testing.T, sign func(nonce []byte, key ed25519.PrivateKey) []byte) *httptest.ResponseRecorder {
	t.Helper()

	return o.replacePhraseWith(t, nil, sign)
}

// replacePhraseWith is replacePhrase with extra body fields, such as the
// public_key an account with no identity sends.
func (o phraseOwner) replacePhraseWith(
	t *testing.T, extra map[string]any, sign func(nonce []byte, key ed25519.PrivateKey) []byte,
) *httptest.ResponseRecorder {
	t.Helper()

	pub, priv, err := ed25519.GenerateKey(nil)
	require.NoError(t, err)

	beginRec, nonce, assertion := o.beginReplace(t, base64.StdEncoding.EncodeToString(pub))
	require.Equal(t, http.StatusOK, beginRec.Code, beginRec.Body.String())

	fields := map[string]any{
		"credential":                json.RawMessage(assertion),
		"recovery_wrapped_identity": replacementBlob,
		"recovery_signature":        base64.StdEncoding.EncodeToString(sign(nonce, priv)),
	}
	maps.Copy(fields, extra)

	body, err := json.Marshal(fields)
	require.NoError(t, err)

	return o.do(http.MethodPut, "/auth/recovery-phrase", string(body), cookieFrom(t, beginRec, "webauthn_ceremony"))
}

func signsReplacement(nonce []byte, key ed25519.PrivateKey) []byte {
	return ed25519.Sign(key, replaceMessage(nonce, replacementBlob))
}

func (o phraseOwner) storedBlobOrEmpty(t *testing.T) string {
	t.Helper()

	var blob sql.NullString
	require.NoError(t, o.store.DB().QueryRow(`SELECT recovery_wrapped_identity FROM users`).Scan(&blob))

	return blob.String
}

func (o phraseOwner) storedBlob(t *testing.T) string {
	t.Helper()

	var blob string
	require.NoError(t, o.store.DB().QueryRow(`SELECT recovery_wrapped_identity FROM users`).Scan(&blob))

	return blob
}

func TestReplacingThePhraseStoresTheNewBlob(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
	require.Equal(t, replacementBlob, o.storedBlob(t))
}

func TestReplacingThePhraseStoresTheNewVerifier(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())

	var verifier string
	require.NoError(t, o.store.DB().QueryRow(`SELECT recovery_verifier FROM users`).Scan(&verifier))
	require.NotEmpty(t, verifier)
}

func TestReplacingThePhraseStoresWhenItWasMade(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())

	var createdAt string
	require.NoError(t, o.store.DB().QueryRow(`SELECT recovery_created_at FROM users`).Scan(&createdAt))
	require.NotEmpty(t, createdAt)
}

func (o phraseOwner) replacedEntries(t *testing.T) []store.AuditLogEntry {
	t.Helper()

	entries, err := o.store.QueryAuditLog(t.Context(), store.AuditLogFilter{})
	require.NoError(t, err)

	var out []store.AuditLogEntry

	for _, e := range entries {
		if e.Action == store.AuditActionRecoveryPhraseReplaced {
			out = append(out, e)
		}
	}

	return out
}

func TestReplacingThePhraseWritesOneAuditEntry(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
	require.Len(t, o.replacedEntries(t), 1)
}

func TestReplacingThePhraseNamesTheOwnerAsTheAuditObject(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())

	id, err := o.store.CurrentUserID(t.Context())
	require.NoError(t, err)
	require.Equal(t, id, o.replacedEntries(t)[0].ObjectID)
}

func TestARefusedReplacementWritesNoAuditEntry(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, func([]byte, ed25519.PrivateKey) []byte { return make([]byte, ed25519.SignatureSize) })
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	require.Empty(t, o.replacedEntries(t))
}

func TestAReplacementWithABadSignatureKeepsTheOldPhrase(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, func([]byte, ed25519.PrivateKey) []byte { return make([]byte, ed25519.SignatureSize) })
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	require.Equal(t, existingBlob, o.storedBlob(t))
}

func TestAReplacementSignedForAnotherNonceIsRefused(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, func(_ []byte, key ed25519.PrivateKey) []byte {
		return ed25519.Sign(key, replaceMessage([]byte("another-nonce-0000"), replacementBlob))
	})
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestAReplacementSignedForAnotherBlobIsRefused(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, func(nonce []byte, key ed25519.PrivateKey) []byte {
		return ed25519.Sign(key, replaceMessage(nonce, "some-other-blob"))
	})
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestBeginningAReplacementNeedsASession(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	req := httptest.NewRequest(http.MethodPost, "/auth/recovery-phrase/begin", bytes.NewReader([]byte(`{}`)))
	rec := httptest.NewRecorder()
	o.mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusUnauthorized, rec.Code)
}

func TestBeginningAReplacementNeedsTheCSRFToken(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	req := httptest.NewRequest(http.MethodPost, "/auth/recovery-phrase/begin", bytes.NewReader([]byte(`{}`)))
	req.AddCookie(o.session)

	rec := httptest.NewRecorder()
	o.mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusUnauthorized, rec.Code)
}

func TestBeginningAReplacementWithABadVerifierIsRefused(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec, _, _ := o.beginReplace(t, base64.StdEncoding.EncodeToString([]byte("too short")))
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestAReplacementCeremonyWorksOnce(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	pub, priv, err := ed25519.GenerateKey(nil)
	require.NoError(t, err)

	beginRec, nonce, assertion := o.beginReplace(t, base64.StdEncoding.EncodeToString(pub))
	body, err := json.Marshal(map[string]any{
		"credential":                json.RawMessage(assertion),
		"recovery_wrapped_identity": replacementBlob,
		"recovery_signature":        base64.StdEncoding.EncodeToString(signsReplacement(nonce, priv)),
	})
	require.NoError(t, err)

	ceremony := cookieFrom(t, beginRec, "webauthn_ceremony")
	require.Equal(t, http.StatusNoContent, o.do(http.MethodPut, "/auth/recovery-phrase", string(body), ceremony).Code)

	again := o.do(http.MethodPut, "/auth/recovery-phrase", string(body), ceremony)
	require.Equal(t, http.StatusBadRequest, again.Code, again.Body.String())
}

// newBareOwner is a signed-in owner with a passkey and no escrowed identity.
func newBareOwner(t *testing.T) phraseOwner {
	t.Helper()

	mux, s := newTestMux(t)
	authenticator, credential, rec := registerCredential(t, mux, nil, "passkey")
	credential.Counter = 1

	return phraseOwner{
		mux: mux, store: s, authenticator: authenticator, credential: credential,
		session: cookieFrom(t, rec, "session"), csrf: cookieFrom(t, rec, "csrf_token"),
	}
}

func (o phraseOwner) storedPublicKey(t *testing.T) string {
	t.Helper()

	var key sql.NullString
	require.NoError(t, o.store.DB().QueryRow(`SELECT public_key FROM users`).Scan(&key))

	return key.String
}

func signsIdentity(publicKey, wrapped string) func([]byte, ed25519.PrivateKey) []byte {
	return func(nonce []byte, key ed25519.PrivateKey) []byte {
		return ed25519.Sign(key, replaceMessageFor(nonce, publicKey, wrapped, replacementBlob))
	}
}

func TestAnAccountWithNoIdentityCanBeginAReplacement(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)

	pub, _, err := ed25519.GenerateKey(nil)
	require.NoError(t, err)

	got, _, _ := o.beginReplace(t, base64.StdEncoding.EncodeToString(pub))
	require.Equal(t, http.StatusOK, got.Code, got.Body.String())
}

func TestReplacingThePhraseOnAnAccountWithNoIdentityStoresTheIdentity(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)

	rec := o.replacePhraseWith(t, map[string]any{"public_key": freshKey}, signsIdentity(freshKey, ""))
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
	require.Equal(t, freshKey, o.storedPublicKey(t))
}

func TestReplacingThePhraseOnAnAccountWithNoIdentityStoresTheBlob(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)

	rec := o.replacePhraseWith(t, map[string]any{"public_key": freshKey}, signsIdentity(freshKey, ""))
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
	require.Equal(t, replacementBlob, o.storedBlob(t))
}

func TestReplacingThePhraseOnAnAccountWithNoIdentityStoresThePasskeyCopy(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)

	rec := o.replacePhraseWith(t,
		map[string]any{"public_key": freshKey, "wrapped_identity": "prf-copy"}, signsIdentity(freshKey, "prf-copy"))
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())

	creds, err := o.store.ListCredentials(t.Context())
	require.NoError(t, err)
	require.Len(t, creds, 1)
	require.Equal(t, "prf-copy", creds[0].WrappedIdentity)
}

func TestANoIdentityReplacementWithoutAPublicKeyIsRefused(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestANoIdentityReplacementWithoutAPublicKeyStoresNothing(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)

	o.replacePhrase(t, signsReplacement)
	require.Empty(t, o.storedBlobOrEmpty(t))
}

func TestAPublicKeySignedForAnotherIsRefused(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)

	rec := o.replacePhraseWith(t, map[string]any{"public_key": freshKey}, signsIdentity(otherKey, ""))
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestAPasskeyCopyNotCoveredByTheSignatureIsRefused(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)

	rec := o.replacePhraseWith(t,
		map[string]any{"public_key": freshKey, "wrapped_identity": "prf-copy"}, signsIdentity(freshKey, ""))
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestAnAccountWithAnIdentityRefusesAnotherOne(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhraseWith(t, map[string]any{"public_key": otherKey}, signsIdentity(otherKey, ""))
	require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
}

func TestAnAccountWithAnIdentityKeepsItWhenAnotherIsRefused(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	o.replacePhraseWith(t, map[string]any{"public_key": otherKey}, signsIdentity(otherKey, ""))
	require.Equal(t, existingBlob, o.storedBlob(t))
}

// begunReplacement is one begin call's outcome: the ceremony cookie, the nonce,
// the passkey's assertion and the key that signs for the new verifier.
type begunReplacement struct {
	ceremony  *http.Cookie
	nonce     []byte
	assertion string
	key       ed25519.PrivateKey
}

func (o phraseOwner) begin(t *testing.T) begunReplacement {
	t.Helper()

	pub, priv, err := ed25519.GenerateKey(nil)
	require.NoError(t, err)

	rec, nonce, assertion := o.beginReplace(t, base64.StdEncoding.EncodeToString(pub))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	return begunReplacement{ceremony: cookieFrom(t, rec, "webauthn_ceremony"), nonce: nonce, assertion: assertion, key: priv}
}

func putBody(t *testing.T, credential json.RawMessage, signature []byte) string {
	t.Helper()

	body, err := json.Marshal(map[string]any{
		"credential":                credential,
		"recovery_wrapped_identity": replacementBlob,
		"recovery_signature":        base64.StdEncoding.EncodeToString(signature),
	})
	require.NoError(t, err)

	return string(body)
}

func TestAReplacementFromAnotherSessionIsRefused(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)
	b := o.begin(t)

	now := time.Now().UTC()
	other := store.Session{
		ID: "another-session", CSRFToken: "another-csrf",
		CreatedAt: now.Format(time.RFC3339), ExpiresAt: now.Add(time.Hour).Format(time.RFC3339),
	}
	require.NoError(t, o.store.CreateSession(t.Context(), other))

	o.session = &http.Cookie{Name: "session", Value: other.ID, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode}
	o.csrf = &http.Cookie{Name: "csrf_token", Value: other.CSRFToken, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode}

	rec := o.do(http.MethodPut, "/auth/recovery-phrase",
		putBody(t, json.RawMessage(b.assertion), ed25519.Sign(b.key, replaceMessage(b.nonce, replacementBlob))), b.ceremony)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestAReplacementWithoutACeremonyCookieIsRefused(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)
	b := o.begin(t)

	rec := o.do(http.MethodPut, "/auth/recovery-phrase",
		putBody(t, json.RawMessage(b.assertion), ed25519.Sign(b.key, replaceMessage(b.nonce, replacementBlob))))
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestAnAssertionMadeForAnotherVerifierIsRefused(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)
	first := o.begin(t)
	second := o.begin(t)

	rec := o.do(http.MethodPut, "/auth/recovery-phrase",
		putBody(t, json.RawMessage(second.assertion), ed25519.Sign(first.key, replaceMessage(first.nonce, replacementBlob))),
		first.ceremony)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestAMalformedAssertionKeepsTheOldPhrase(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)
	b := o.begin(t)

	rec := o.do(http.MethodPut, "/auth/recovery-phrase",
		putBody(t, json.RawMessage(`{}`), ed25519.Sign(b.key, replaceMessage(b.nonce, replacementBlob))), b.ceremony)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	require.Equal(t, existingBlob, o.storedBlob(t))
}

func TestAClonedAuthenticatorIsRefused(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)
	_, err := o.store.DB().ExecContext(t.Context(), `UPDATE webauthn_credentials SET sign_count = 50`)
	require.NoError(t, err)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	require.Equal(t, existingBlob, o.storedBlob(t))
}

func TestReplacingThePhraseRecordsThePasskeyUse(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())

	var count uint32
	require.NoError(t, o.store.DB().QueryRowContext(t.Context(), `SELECT sign_count FROM webauthn_credentials`).Scan(&count))
	require.Positive(t, count)
}

func TestAStoreFaultWhileRecordingThePasskeyUseAnswers500(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)
	_, err := o.store.DB().ExecContext(t.Context(),
		`CREATE TRIGGER refuse_usage BEFORE UPDATE ON webauthn_credentials BEGIN SELECT RAISE(ABORT, 'disk fault'); END`)
	require.NoError(t, err)

	rec := o.replacePhrase(t, signsReplacement)
	require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
}

func TestAStoreFaultDoesNotLeakItsTextToTheClient(t *testing.T) {
	t.Parallel()

	o := newPhraseOwner(t)
	_, err := o.store.DB().ExecContext(t.Context(),
		`CREATE TRIGGER refuse_usage BEFORE UPDATE ON webauthn_credentials BEGIN SELECT RAISE(ABORT, 'disk fault'); END`)
	require.NoError(t, err)

	rec := o.replacePhrase(t, signsReplacement)
	require.NotContains(t, rec.Body.String(), "disk fault")
}

// freshKey and otherKey are real age recipients: the server refuses a public
// key it can't parse, since a bad one would be stored for good.
var freshKey, otherKey = newRecipient(), newRecipient()

func newRecipient() string {
	id, err := age.GenerateX25519Identity() //nolint:staticcheck // short enough for the spec's public_key limit (alrayyes/hush-hush#1199)
	if err != nil {
		panic(err)
	}

	return id.Recipient().String()
}

func TestReplacePhraseRefusesAPublicKeyThatIsNotAnAgeRecipient(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)
	rec := o.replacePhraseWith(t, map[string]any{"public_key": "age1fresh"}, signsIdentity("age1fresh", ""))

	require.Equal(t, http.StatusBadRequest, rec.Code)
}

func TestReplacePhraseStoresNothingForAPublicKeyThatIsNotAnAgeRecipient(t *testing.T) {
	t.Parallel()

	o := newBareOwner(t)
	o.replacePhraseWith(t, map[string]any{"public_key": "age1fresh"}, signsIdentity("age1fresh", ""))

	require.Empty(t, o.storedPublicKey(t))
}
