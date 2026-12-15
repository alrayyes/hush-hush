package api_test

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/descope/virtualwebauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// lengthPrefixed is the encoding ADR 44 gives every signed field: four bytes of
// big-endian length, then the bytes.
func lengthPrefixed(parts ...[]byte) []byte {
	var out []byte

	for _, p := range parts {
		out = binary.BigEndian.AppendUint32(out, uint32(len(p))) //nolint:gosec // test fields are tiny
		out = append(out, p...)
	}

	return out
}

// escrowMessage is what the recovery verifier signs on a first registration:
// the label, the registration challenge and a hash of the fields stored with it.
func escrowMessage(challenge, publicKey, blob, verifier string) []byte {
	fields := sha256.Sum256(lengthPrefixed([]byte(publicKey), []byte(blob), []byte(verifier)))

	return lengthPrefixed([]byte("register-escrow-v1"), []byte(challenge), fields[:])
}

// registerWithRecoveryVerifier runs a first registration whose request is built
// from the ceremony's challenge, the way the browser's must be.
func registerWithRecoveryVerifier(
	t *testing.T, mux *http.ServeMux, build func(challenge string) hushhush.RegistrationFinishRequest,
) *httptest.ResponseRecorder {
	t.Helper()

	beginRec := httptest.NewRecorder()
	mux.ServeHTTP(beginRec, httptest.NewRequest(http.MethodPost, "/auth/register/begin", nil))
	require.Equal(t, http.StatusOK, beginRec.Code, beginRec.Body.String())

	options, err := virtualwebauthn.ParseAttestationOptions(beginRec.Body.String())
	require.NoError(t, err)

	attestation := virtualwebauthn.CreateAttestationResponse(
		testRelyingParty(), virtualwebauthn.NewAuthenticator(), virtualwebauthn.NewCredential(virtualwebauthn.KeyTypeEC2), *options)

	req := build(base64.RawURLEncoding.EncodeToString(options.Challenge))
	req.Credential = json.RawMessage(attestation)

	body, err := json.Marshal(req)
	require.NoError(t, err)

	finishReq := httptest.NewRequest(http.MethodPost, "/auth/register/finish", bytes.NewReader(body))
	finishReq.Header.Set("Content-Type", "application/json")
	finishReq.AddCookie(cookieFrom(t, beginRec, "webauthn_ceremony"))

	finishRec := httptest.NewRecorder()
	mux.ServeHTTP(finishRec, finishReq)

	return finishRec
}

// signedEscrow builds a request whose verifier signs it correctly, then lets
// tamper change it.
func signedEscrow(tamper func(*hushhush.RegistrationFinishRequest, ed25519.PrivateKey)) func(string) hushhush.RegistrationFinishRequest {
	return func(challenge string) hushhush.RegistrationFinishRequest {
		pub, priv, _ := ed25519.GenerateKey(nil)
		req := hushhush.RegistrationFinishRequest{
			PublicKey:               "age1exampleexampleexample",
			RecoveryWrappedIdentity: "recovery-wrapped-identity",
			RecoveryVerifier:        base64.StdEncoding.EncodeToString(pub),
		}

		if tamper != nil {
			tamper(&req, priv)
		}

		sig := ed25519.Sign(priv, escrowMessage(challenge, req.PublicKey, req.RecoveryWrappedIdentity, req.RecoveryVerifier))
		if req.RecoverySignature == "" {
			req.RecoverySignature = base64.StdEncoding.EncodeToString(sig)
		}

		return req
	}
}

func TestFirstRegistrationStoresTheRecoveryVerifier(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, signedEscrow(nil))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var verifier string
	require.NoError(t, s.DB().QueryRow(`SELECT recovery_verifier FROM users`).Scan(&verifier))
	require.NotEmpty(t, verifier)
}

func TestFirstRegistrationStoresWhenTheRecoveryPhraseWasMade(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, signedEscrow(nil))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var createdAt string
	require.NoError(t, s.DB().QueryRow(`SELECT recovery_created_at FROM users`).Scan(&createdAt))
	require.NotEmpty(t, createdAt)
}

func TestARegistrationWithABlobAndNoVerifierIsRefused(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, func(string) hushhush.RegistrationFinishRequest {
		return hushhush.RegistrationFinishRequest{
			PublicKey:               "age1exampleexampleexample",
			RecoveryWrappedIdentity: "recovery-wrapped-identity",
		}
	})

	assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestARegistrationWithABlobAndNoVerifierStoresNothing(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	registerWithRecoveryVerifier(t, mux, func(string) hushhush.RegistrationFinishRequest {
		return hushhush.RegistrationFinishRequest{
			PublicKey:               "age1exampleexampleexample",
			RecoveryWrappedIdentity: "recovery-wrapped-identity",
		}
	})

	creds, err := s.ListCredentials(t.Context())
	require.NoError(t, err)

	assert.Empty(t, creds)
}

func TestASignedInCallerSendingEscrowFieldsIsRefused(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)
	_, _, firstRec := registerCredential(t, mux, nil, "first passkey")

	rec := registerCredentialWithEscrow(t, mux, cookieFrom(t, firstRec, "session"), "second passkey",
		hushhush.RegistrationFinishRequest{
			PublicKey:               "age1anotheridentityexample",
			RecoveryWrappedIdentity: "another-blob",
		})

	assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestARecoverySignatureWithoutAVerifierIsRefused(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, func(challenge string) hushhush.RegistrationFinishRequest {
		req := signedEscrow(nil)(challenge)
		req.RecoveryVerifier = ""

		return req
	})
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestARecoverySignatureMadeForAnotherPublicKeyIsRefused(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, func(challenge string) hushhush.RegistrationFinishRequest {
		req := signedEscrow(nil)(challenge)
		req.PublicKey = "age1anotherexampleexample"

		return req
	})
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestARecoveryVerifierWithABadSignatureStoresNothing(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, signedEscrow(func(req *hushhush.RegistrationFinishRequest, _ ed25519.PrivateKey) {
		req.RecoverySignature = base64.StdEncoding.EncodeToString(make([]byte, ed25519.SignatureSize))
	}))
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())

	stored, err := s.ListCredentials(t.Context())
	require.NoError(t, err)
	require.Empty(t, stored)
}

func TestARecoveryVerifierSignedForAnotherChallengeIsRefused(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	build := signedEscrow(nil)
	rec := registerWithRecoveryVerifier(t, mux, func(string) hushhush.RegistrationFinishRequest {
		return build("another-registration-challenge")
	})
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestARecoveryVerifierWithoutAWrappedIdentityIsRefused(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, signedEscrow(func(req *hushhush.RegistrationFinishRequest, _ ed25519.PrivateKey) {
		req.RecoveryWrappedIdentity = ""
	}))
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestARecoveryVerifierThatIsNotAnEd25519KeyIsRefused(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, signedEscrow(func(req *hushhush.RegistrationFinishRequest, _ ed25519.PrivateKey) {
		req.RecoveryVerifier = base64.StdEncoding.EncodeToString([]byte("too short"))
	}))
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestARecoveryVerifierWithoutASignatureIsRefused(t *testing.T) {
	t.Parallel()

	mux, _ := newTestMux(t)

	rec := registerWithRecoveryVerifier(t, mux, func(challenge string) hushhush.RegistrationFinishRequest {
		req := signedEscrow(nil)(challenge)
		req.RecoverySignature = ""

		return req
	})
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}
