package api

import (
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
)

const (
	labelRecoverComplete    = "recover-complete-v1"
	labelRecoverCompleteNew = "recover-complete-new-v1"
)

// RecoverCompleteRequest is the POST /auth/recover/complete body. Both
// signatures cover the label, the ceremony id and a hash of the three fields a
// browser chooses after proving the phrase: the passkey's wrapped identity,
// the new phrase's wrapped identity and its verifier. The passkey's
// attestation isn't in the hash: it only verifies against the challenge of the
// ceremony the cookie names, which already binds it to this call.
type RecoverCompleteRequest struct {
	CeremonyID              string          `json:"ceremony_id" maxLength:"64"`
	Credential              json.RawMessage `json:"credential"`
	Nickname                string          `json:"nickname,omitempty" maxLength:"100"`
	WrappedIdentity         string          `json:"wrapped_identity,omitempty" maxLength:"4096"`
	RecoveryWrappedIdentity string          `json:"recovery_wrapped_identity" maxLength:"4096"`
	RecoveryVerifier        string          `json:"recovery_verifier" maxLength:"64"`
	OldSignature            string          `json:"old_signature" maxLength:"128"`
	NewSignature            string          `json:"new_signature" maxLength:"128"`
}

// completeMessage is what each verifier signs: the label for its side, the
// ceremony id and the hash of the fields.
func completeMessage(label string, req RecoverCompleteRequest) []byte {
	fields := sha256.Sum256(lengthPrefixed(
		[]byte(req.WrappedIdentity), []byte(req.RecoveryWrappedIdentity), []byte(req.RecoveryVerifier),
	))

	return lengthPrefixed([]byte(label), []byte(req.CeremonyID), fields[:])
}

// handleCompleteRecover finishes a recovery sign-in. It checks the ceremony
// cookie, both signatures and the new passkey's attestation, and only then
// swaps the owner's sign-in material in one transaction. Every failed check
// answers the same 401.
func handleCompleteRecover(s objectStore, wa *webauthn.WebAuthn) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if wa == nil {
			writeError(w, r, http.StatusBadRequest, errPublicURLRequired.Error())

			return
		}

		var req RecoverCompleteRequest
		if !decodeRequest(w, r, &req) {
			return
		}

		completion, err := checkRecoverComplete(r, s, wa, req)
		if err != nil {
			writeRecoverError(w, r, err)

			return
		}

		if err := s.CompleteRecovery(r.Context(), completion); err != nil {
			writeRecoverError(w, r, err)

			return
		}

		setSessionCookies(w, completion.Session)
		http.SetCookie(w, &http.Cookie{
			Name: recoverCookieName, Value: "", Path: recoverCookiePath, MaxAge: -1,
			HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode,
		})
		writeJSON(w, http.StatusOK, credentialFromStore(completion.Credential))
	}
}

// writeRecoverError answers every refusal with the same 401 and anything else
// as a server error.
func writeRecoverError(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, errRecoveryRefused) || errors.Is(err, store.ErrRecoveryCeremonyNotFound) ||
		errors.Is(err, store.ErrRecoveryMaterialMissing) {
		writeError(w, r, http.StatusUnauthorized, errRecoveryRefused.Error())

		return
	}

	writeInternalError(w, r, err)
}

// checkRecoverComplete returns what to store, or errRecoveryRefused when any
// proof fails. The signature checks run whatever came before them, so a wrong
// cookie costs the same as a wrong signature.
func checkRecoverComplete(r *http.Request, s objectStore, wa *webauthn.WebAuthn, req RecoverCompleteRequest) (store.RecoveryCompletion, error) {
	oldVerifier, _, err := s.CurrentUserRecovery(r.Context())
	if err != nil {
		return store.RecoveryCompletion{}, fmt.Errorf("read recovery verifier: %w", err)
	}

	signed := signaturesVerify(oldVerifier, req)

	ceremony, err := s.RecoveryCeremony(r.Context(), req.CeremonyID)
	if err != nil && !errors.Is(err, store.ErrRecoveryCeremonyNotFound) {
		return store.RecoveryCompletion{}, fmt.Errorf("read recovery ceremony: %w", err)
	}

	known := err == nil && cookieMatches(r, ceremony)

	if !signed || !known || req.RecoveryWrappedIdentity == "" {
		return store.RecoveryCompletion{}, errRecoveryRefused
	}

	credential, err := verifyNewPasskey(wa, ceremony, req)
	if err != nil {
		return store.RecoveryCompletion{}, errRecoveryRefused
	}

	return buildRecoveryCompletion(r, s, credential, req, oldVerifier)
}

// signaturesVerify reports whether the old verifier signed the request as
// the old phrase and the new one as the new phrase. Both checks always run.
func signaturesVerify(oldVerifier string, req RecoverCompleteRequest) bool {
	oldKey, oldErr := decodeVerifier(oldVerifier)
	if oldErr != nil {
		oldKey = dummyVerifier
	}

	newKey, newErr := decodeVerifier(req.RecoveryVerifier)
	if newErr != nil {
		newKey = dummyVerifier
	}

	oldSig, _ := base64.StdEncoding.DecodeString(req.OldSignature)
	newSig, _ := base64.StdEncoding.DecodeString(req.NewSignature)
	oldOK := ed25519.Verify(oldKey, completeMessage(labelRecoverComplete, req), oldSig)
	newOK := ed25519.Verify(newKey, completeMessage(labelRecoverCompleteNew, req), newSig)

	return oldOK && newOK && oldErr == nil && newErr == nil
}

// cookieMatches compares the hash of the cookie's secret with the one saved.
func cookieMatches(r *http.Request, c store.RecoveryCeremony) bool {
	cookie, err := r.Cookie(recoverCookieName)
	if err != nil {
		return false
	}

	hash := sha256.Sum256([]byte(cookie.Value))

	return subtle.ConstantTimeCompare([]byte(hex.EncodeToString(hash[:])), []byte(c.SecretHash)) == 1
}

// verifyNewPasskey checks the attestation against the session the ceremony
// saved when the phrase was proved.
func verifyNewPasskey(wa *webauthn.WebAuthn, c store.RecoveryCeremony, req RecoverCompleteRequest) (*webauthn.Credential, error) {
	var session webauthn.SessionData
	if err := json.Unmarshal(c.Data, &session); err != nil {
		return nil, fmt.Errorf("read saved session: %w", err)
	}

	parsed, err := protocol.ParseCredentialCreationResponseBytes(req.Credential)
	if err != nil {
		return nil, errMalformedCredentialResponse
	}

	credential, err := wa.CreateCredential(adminUser{}, session, parsed)
	if err != nil {
		return nil, fmt.Errorf("verify new passkey: %w", err)
	}

	return credential, nil
}

// buildRecoveryCompletion assembles the rows to store, with a session that
// does not count as a recent passkey check: its creation time is set back past
// the window, so adding a passkey still asks for a real tap.
func buildRecoveryCompletion(
	r *http.Request, s objectStore, credential *webauthn.Credential, req RecoverCompleteRequest, oldVerifier string,
) (store.RecoveryCompletion, error) {
	userID, err := s.CurrentUserID(r.Context())
	if err != nil {
		return store.RecoveryCompletion{}, fmt.Errorf("read user id: %w", err)
	}

	sess, err := newSession()
	if err != nil {
		return store.RecoveryCompletion{}, err
	}

	sess.CreatedAt = time.Now().UTC().Add(-freshCheckWindow - time.Minute).Format(time.RFC3339)

	return store.RecoveryCompletion{
		CeremonyID:       req.CeremonyID,
		OldVerifier:      oldVerifier,
		Credential:       buildStoredCredential(credential, req.Nickname, 1, userID, req.WrappedIdentity),
		RecoveryBlob:     req.RecoveryWrappedIdentity,
		RecoveryVerifier: req.RecoveryVerifier,
		Session:          sess,
		IP:               sourceIPFrom(r),
	}, nil
}
