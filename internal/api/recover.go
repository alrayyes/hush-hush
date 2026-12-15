package api

import (
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/go-webauthn/webauthn/webauthn"
)

// Recovery sign-in (ADR 44). begin keeps no state: the id it returns is signed
// by a key that lives only in this process, so a restart voids ids in flight.
const (
	labelRecoverID        = "recover-id-v1"
	labelRecoverChallenge = "recover-challenge-v1"
	labelRecoverProve     = "recover-prove-v1"

	recoverIDTTL       = 2 * time.Minute
	recoverCeremonyTTL = 30 * time.Minute
	recoverNonceSize   = 16
	recoverIDSize      = 8 + recoverNonceSize + sha256.Size

	recoverCookieName = "recovery_ceremony"
	recoverCookiePath = "/auth/recover/complete"
)

// errRecoveryRefused is the one answer every failed proof gets, so the reply
// doesn't say which part was wrong.
var errRecoveryRefused = errors.New("the recovery phrase was not accepted")

// RecoverBeginResponse is the POST /auth/recover/begin response.
type RecoverBeginResponse struct {
	ID        string `json:"id"`
	Challenge string `json:"challenge"`
}

// RecoverProveRequest is the POST /auth/recover/prove body.
type RecoverProveRequest struct {
	ID        string `json:"id" maxLength:"128"`
	Signature string `json:"signature" maxLength:"128"`
}

// RecoverProveResponse is the POST /auth/recover/prove response.
type RecoverProveResponse struct {
	CeremonyID              string          `json:"ceremony_id"`
	Options                 json.RawMessage `json:"options"`
	RecoveryWrappedIdentity string          `json:"recovery_wrapped_identity"`
}

// recoveryIDs makes and checks the ids begin hands out.
type recoveryIDs struct {
	key []byte
	now func() time.Time
}

func newRecoveryIDs(now func() time.Time) (recoveryIDs, error) {
	key := make([]byte, sha256.Size)
	if _, err := rand.Read(key); err != nil {
		return recoveryIDs{}, fmt.Errorf("make recovery key: %w", err)
	}

	return recoveryIDs{key: key, now: now}, nil
}

func (r recoveryIDs) mac(label string, parts ...[]byte) []byte {
	h := hmac.New(sha256.New, r.key)
	h.Write(lengthPrefixed(append([][]byte{[]byte(label)}, parts...)...))

	return h.Sum(nil)
}

// issue returns expiry || nonce || mac.
func (r recoveryIDs) issue() ([]byte, error) {
	body := make([]byte, 8+recoverNonceSize)
	binary.BigEndian.PutUint64(body, uint64(r.now().Add(recoverIDTTL).Unix())) //nolint:gosec // a Unix time after 1970

	if _, err := rand.Read(body[8:]); err != nil {
		return nil, fmt.Errorf("read random bytes: %w", err)
	}

	return slices.Concat(body, r.mac(labelRecoverID, body[:8], body[8:])), nil
}

// nonce checks the id's shape, MAC and expiry, and returns its nonce.
func (r recoveryIDs) nonce(id []byte) ([]byte, bool) {
	if len(id) != recoverIDSize {
		return nil, false
	}

	body, tag := id[:8+recoverNonceSize], id[8+recoverNonceSize:]
	if !hmac.Equal(tag, r.mac(labelRecoverID, body[:8], body[8:])) {
		return nil, false
	}

	if r.now().Unix() >= int64(binary.BigEndian.Uint64(body)) { //nolint:gosec // issued by this process
		return nil, false
	}

	return body[8:], true
}

// challenge covers the id's expiry and nonce, not its MAC, so a forged MAC
// leaves the challenge intact and only the MAC check can refuse it.
func (r recoveryIDs) challenge(id []byte) []byte {
	if len(id) < 8+recoverNonceSize {
		return nil
	}

	return r.mac(labelRecoverChallenge, id[:8], id[8:8+recoverNonceSize])
}

func handleBeginRecover(ids recoveryIDs) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := ids.issue()
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		writeJSON(w, http.StatusOK, RecoverBeginResponse{
			ID:        base64.StdEncoding.EncodeToString(id),
			Challenge: base64.StdEncoding.EncodeToString(ids.challenge(id)),
		})
	}
}

// dummyVerifier stands in when the account has no usable verifier, so a missing
// verifier costs the same Ed25519 check as a wrong one.
var dummyVerifier = make(ed25519.PublicKey, ed25519.PublicKeySize)

// handleProveRecover checks the phrase's signature and, only then, keeps a
// ceremony for the new passkey.
func handleProveRecover(s objectStore, wa *webauthn.WebAuthn, ids recoveryIDs) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if wa == nil {
			writeError(w, r, http.StatusBadRequest, errPublicURLRequired.Error())

			return
		}

		var req RecoverProveRequest
		if !decodeRequest(w, r, &req) {
			return
		}

		verifier, wrapped, err := s.CurrentUserRecovery(r.Context())
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		nonce, ok := checkRecoverProof(ids, req, verifier)
		if !ok {
			writeError(w, r, http.StatusUnauthorized, errRecoveryRefused.Error())

			return
		}

		resp, err := startRecoverCeremony(w, r, s, wa, nonce, wrapped)
		switch {
		case errors.Is(err, store.ErrRecoveryNonceUsed):
			writeError(w, r, http.StatusUnauthorized, errRecoveryRefused.Error())
		case err != nil:
			writeInternalError(w, r, err)
		default:
			writeJSON(w, http.StatusOK, resp)
		}
	}
}

// checkRecoverProof returns the id's nonce when the id is genuine and unexpired
// and the signature verifies. It always runs one Ed25519 verification.
func checkRecoverProof(ids recoveryIDs, req RecoverProveRequest, verifier string) ([]byte, bool) {
	key, keyErr := decodeVerifier(verifier)
	if keyErr != nil {
		key = dummyVerifier
	}

	sig, _ := base64.StdEncoding.DecodeString(req.Signature)
	id, idErr := base64.StdEncoding.DecodeString(req.ID)
	message := lengthPrefixed([]byte(labelRecoverProve), id, ids.challenge(id))
	verified := ed25519.Verify(key, message, sig)
	nonce, genuine := ids.nonce(id)

	if !verified || keyErr != nil || !genuine || idErr != nil {
		return nil, false
	}

	return nonce, true
}

func startRecoverCeremony(
	w http.ResponseWriter, r *http.Request, s objectStore, wa *webauthn.WebAuthn, nonce []byte, wrapped string,
) (RecoverProveResponse, error) {
	creation, session, err := wa.BeginRegistration(adminUser{}, webauthn.WithExtensions(webauthn.WithExtensionPRFSupport()))
	if err != nil {
		return RecoverProveResponse{}, fmt.Errorf("begin recovery registration: %w", err)
	}

	data, err := json.Marshal(session)
	if err != nil {
		return RecoverProveResponse{}, fmt.Errorf("marshal session: %w", err)
	}

	options, err := json.Marshal(creation)
	if err != nil {
		return RecoverProveResponse{}, fmt.Errorf("marshal options: %w", err)
	}

	id, err := randomToken(16)
	if err != nil {
		return RecoverProveResponse{}, err
	}

	secret, err := randomToken(16)
	if err != nil {
		return RecoverProveResponse{}, err
	}

	hash := sha256.Sum256([]byte(secret))
	now := time.Now().UTC()

	if err := s.SaveRecoveryCeremony(r.Context(), store.RecoveryCeremony{
		ID: id, SecretHash: hex.EncodeToString(hash[:]), BeginNonce: base64.StdEncoding.EncodeToString(nonce), Data: data,
		CreatedAt: now.Format(time.RFC3339), ExpiresAt: now.Add(recoverCeremonyTTL).Format(time.RFC3339),
	}); err != nil {
		return RecoverProveResponse{}, fmt.Errorf("save recovery ceremony: %w", err)
	}

	http.SetCookie(w, &http.Cookie{
		Name: recoverCookieName, Value: secret, Path: recoverCookiePath,
		HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode,
		MaxAge: int(recoverCeremonyTTL.Seconds()),
	})

	return RecoverProveResponse{CeremonyID: id, Options: options, RecoveryWrappedIdentity: wrapped}, nil
}
