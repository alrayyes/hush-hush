package api

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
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
	labelPhraseReplace          = "phrase-replace-v1"
	labelPhraseReplaceChallenge = "phrase-replace-challenge-v1"
	phraseCeremonyKind          = "phrase-replace"
	// phraseCeremonyTTL is longer than a passkey ceremony: the person writes
	// the new phrase down between the two calls.
	phraseCeremonyTTL = 30 * time.Minute
)

var (
	errPhraseCeremonyGone    = errors.New("phrase replacement expired or not found")
	errPhraseWrongSession    = errors.New("phrase replacement belongs to another session")
	errPhraseSignatureWrong  = errors.New("recovery_signature does not match this replacement")
	errPhrasePasskeyInvalid  = errors.New("the passkey assertion was not accepted")
	errPhraseBlobMissing     = errors.New("recovery_wrapped_identity is required")
	errPhraseVerifierInvalid = errors.New("recovery_verifier is not an Ed25519 public key")
	errPhraseKeyRequired     = errors.New("public_key is required for an account with no identity")
	errPhraseCopyNeedsKey    = errors.New("wrapped_identity goes with public_key")
	errPhraseKeyInvalid      = errors.New("public_key is not an age public key")
)

// PhraseReplaceBeginRequest is the POST /auth/recovery-phrase/begin body.
// Matches components.schemas.PhraseReplaceBeginRequest in api/openapi.yaml.
type PhraseReplaceBeginRequest struct {
	RecoveryVerifier string `json:"recovery_verifier" maxLength:"64"`
}

// PhraseReplaceBeginResponse carries the nonce the new verifier signs and the
// passkey assertion options.
type PhraseReplaceBeginResponse struct {
	Nonce   string          `json:"nonce"`
	Options json.RawMessage `json:"options"`
}

// PhraseReplaceRequest is the PUT /auth/recovery-phrase body.
type PhraseReplaceRequest struct {
	Credential              json.RawMessage `json:"credential"`
	RecoveryWrappedIdentity string          `json:"recovery_wrapped_identity" maxLength:"4096"`
	RecoverySignature       string          `json:"recovery_signature" maxLength:"128"`
	// PublicKey and WrappedIdentity are only sent for an account with no
	// escrowed identity yet: the new identity's public key and the asserting
	// passkey's own wrapped copy. The signature covers both.
	PublicKey       string `json:"public_key,omitempty" maxLength:"128"`
	WrappedIdentity string `json:"wrapped_identity,omitempty" maxLength:"4096"`
}

// phraseCeremony is what the begin call keeps for the PUT.
type phraseCeremony struct {
	Session   webauthn.SessionData `json:"session"`
	Nonce     []byte               `json:"nonce"`
	Verifier  string               `json:"verifier"`
	SessionID string               `json:"session_id"`
}

// phraseChallenge binds the passkey assertion to this nonce and verifier.
func phraseChallenge(nonce []byte, verifier string) []byte {
	sum := sha256.Sum256(lengthPrefixed([]byte(labelPhraseReplaceChallenge), nonce, []byte(verifier)))

	return sum[:]
}

// phraseMessage is what the new verifier signs: the nonce and a hash of the
// public key, the passkey's wrapped copy and the blob, the first two empty when
// the account already has an identity.
func phraseMessage(nonce []byte, req PhraseReplaceRequest) []byte {
	fields := sha256.Sum256(lengthPrefixed([]byte(req.PublicKey), []byte(req.WrappedIdentity), []byte(req.RecoveryWrappedIdentity)))

	return lengthPrefixed([]byte(labelPhraseReplace), nonce, fields[:])
}

func decodeVerifier(verifier string) (ed25519.PublicKey, error) {
	key, err := base64.StdEncoding.DecodeString(verifier)
	if err != nil || len(key) != ed25519.PublicKeySize {
		return nil, errPhraseVerifierInvalid
	}

	return key, nil
}

// handleBeginPhraseReplace starts replacing the recovery phrase: it keeps the
// new verifier with a fresh nonce and asks the passkey to assert over both.
func handleBeginPhraseReplace(s objectStore, wa *webauthn.WebAuthn) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if wa == nil {
			writeError(w, r, http.StatusBadRequest, errPublicURLRequired.Error())

			return
		}

		var req PhraseReplaceBeginRequest
		if !decodeRequest(w, r, &req) {
			return
		}

		if status, err := checkPhraseBegin(req); err != nil {
			writeStatusError(w, r, status, err)

			return
		}

		user, err := loadAdminUser(r.Context(), s)
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		resp, status, err := startPhraseCeremony(w, r, s, wa, user, req.RecoveryVerifier)
		if err != nil {
			writeStatusError(w, r, status, err)

			return
		}

		writeJSON(w, http.StatusOK, resp)
	}
}

// startPhraseCeremony makes the nonce and challenge, asks the passkey to
// assert over them and keeps the ceremony. A non-200 status goes with an error.
func startPhraseCeremony(
	w http.ResponseWriter, r *http.Request, s objectStore, wa *webauthn.WebAuthn, user adminUser, verifier string,
) (PhraseReplaceBeginResponse, int, error) {
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		return PhraseReplaceBeginResponse{}, http.StatusInternalServerError, fmt.Errorf("read random bytes: %w", err)
	}

	challenge := phraseChallenge(nonce, verifier)

	assertion, session, err := wa.BeginLogin(user,
		webauthn.WithUserVerification(protocol.VerificationRequired),
		func(o *protocol.PublicKeyCredentialRequestOptions) error {
			o.Challenge = challenge

			return nil
		},
	)
	if err != nil {
		return PhraseReplaceBeginResponse{}, http.StatusBadRequest, fmt.Errorf("begin replacement: %w", err)
	}

	sess, _ := r.Context().Value(sessionContextKey{}).(store.Session)

	if err := savePhraseCeremony(w, r, s, phraseCeremony{
		Session: *session, Nonce: nonce, Verifier: verifier, SessionID: sess.ID,
	}); err != nil {
		return PhraseReplaceBeginResponse{}, http.StatusInternalServerError, err
	}

	options, err := json.Marshal(assertion)
	if err != nil {
		return PhraseReplaceBeginResponse{}, http.StatusInternalServerError, fmt.Errorf("marshal options: %w", err)
	}

	return PhraseReplaceBeginResponse{Nonce: base64.StdEncoding.EncodeToString(nonce), Options: options}, http.StatusOK, nil
}

func savePhraseCeremony(w http.ResponseWriter, r *http.Request, s objectStore, c phraseCeremony) error {
	data, err := json.Marshal(c)
	if err != nil {
		return fmt.Errorf("marshal phrase ceremony: %w", err)
	}

	id, err := randomToken(16)
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	if err := s.SaveCeremony(r.Context(), id, phraseCeremonyKind, data,
		now.Format(time.RFC3339), now.Add(phraseCeremonyTTL).Format(time.RFC3339),
	); err != nil {
		return fmt.Errorf("save phrase ceremony: %w", err)
	}

	http.SetCookie(w, &http.Cookie{
		Name: ceremonyCookieName, Value: id, Path: "/",
		HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode,
		MaxAge: int(phraseCeremonyTTL.Seconds()),
	})

	return nil
}

func consumePhraseCeremony(r *http.Request, s objectStore) (phraseCeremony, error) {
	var c phraseCeremony

	cookie, err := r.Cookie(ceremonyCookieName)
	if err != nil {
		return c, errPhraseCeremonyGone
	}

	data, err := s.GetAndDeleteCeremony(r.Context(), cookie.Value, phraseCeremonyKind)
	if err != nil {
		return c, errPhraseCeremonyGone
	}

	if err := json.Unmarshal(data, &c); err != nil {
		return c, serverFault{fmt.Errorf("unmarshal phrase ceremony: %w", err)}
	}

	return c, nil
}

// handleReplacePhrase finishes the replacement: the passkey asserts with user
// verification, the new verifier signs the new blob, and only then are the
// blob, verifier and date swapped in one write.
func handleReplacePhrase(s objectStore, wa *webauthn.WebAuthn) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if wa == nil {
			writeError(w, r, http.StatusBadRequest, errPublicURLRequired.Error())

			return
		}

		var req PhraseReplaceRequest
		if !decodeRequest(w, r, &req) {
			return
		}

		user, err := loadAdminUser(r.Context(), s)
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		ceremony, err := consumePhraseCeremony(r, s)
		if err != nil {
			writeReplaceError(w, r, err)

			return
		}

		credentialID, err := checkPhraseReplacement(r, s, wa, user, ceremony, req)
		if err != nil {
			writeReplaceError(w, r, err)

			return
		}

		switch err := storePhrase(r, s, ceremony.Verifier, credentialID, req); {
		case errors.Is(err, store.ErrNoEscrowedIdentity), errors.Is(err, store.ErrEscrowExists):
			writeError(w, r, http.StatusConflict, err.Error())
		case errors.Is(err, errPhraseKeyRequired), errors.Is(err, errPhraseCopyNeedsKey),
			errors.Is(err, errPhraseKeyInvalid):
			writeError(w, r, http.StatusBadRequest, err.Error())
		case err != nil:
			writeInternalError(w, r, err)
		default:
			if !recordPhraseReplaced(s, w, r) {
				return
			}

			clearCeremonyCookie(w)
			w.WriteHeader(http.StatusNoContent)
		}
	}
}

// storePhrase swaps in the new phrase. An account with an identity takes only
// the blob; one with none takes the identity too, from the request, and a
// request that sends a key to an account that has one is a conflict.
func storePhrase(r *http.Request, s objectStore, verifier, credentialID string, req PhraseReplaceRequest) error {
	existing, err := s.CurrentUserPublicKey(r.Context())
	if err != nil {
		return fmt.Errorf("read public key: %w", err)
	}

	now := time.Now().UTC().Format(time.RFC3339)

	switch {
	case existing != "" && req.PublicKey != "":
		return store.ErrEscrowExists
	case existing != "" && req.WrappedIdentity != "":
		return errPhraseCopyNeedsKey
	case existing != "":
		return wrapStore("replace recovery phrase", s.ReplaceRecoveryPhrase(r.Context(), req.RecoveryWrappedIdentity, verifier, now))
	case req.PublicKey == "":
		return errPhraseKeyRequired
	case !isAgeRecipient(req.PublicKey):
		return errPhraseKeyInvalid
	default:
		return wrapStore("set recovery identity", s.SetRecoveryIdentity(r.Context(), req.PublicKey,
			req.RecoveryWrappedIdentity, verifier, now, credentialID, req.WrappedIdentity))
	}
}

// recordPhraseReplaced appends the audit row for a replaced phrase, with the
// owner's user id as the object since the log is per object. It runs after the
// swap commits, as the token handlers' audit writes do, so a failed write
// answers 500 with the new phrase already in place.
func recordPhraseReplaced(s objectStore, w http.ResponseWriter, r *http.Request) bool {
	id, err := s.CurrentUserID(r.Context())
	if err != nil {
		writeInternalError(w, r, err)

		return false
	}

	return recordTokenAudit(s, w, r, store.AuditActionRecoveryPhraseReplaced, id)
}

// checkPhraseReplacement runs every check that must pass before anything is
// stored: same session, signature from the new verifier, a fresh assertion.
func checkPhraseReplacement(
	r *http.Request, s objectStore, wa *webauthn.WebAuthn, user adminUser, c phraseCeremony, req PhraseReplaceRequest,
) (string, error) {
	sess, _ := r.Context().Value(sessionContextKey{}).(store.Session)
	if sess.ID != c.SessionID {
		return "", errPhraseWrongSession
	}

	if req.RecoveryWrappedIdentity == "" {
		return "", errPhraseBlobMissing
	}

	key, err := decodeVerifier(c.Verifier)
	if err != nil {
		return "", err
	}

	sig, err := base64.StdEncoding.DecodeString(req.RecoverySignature)
	if err != nil || !ed25519.Verify(key, phraseMessage(c.Nonce, req), sig) {
		return "", errPhraseSignatureWrong
	}

	parsed, err := protocol.ParseCredentialRequestResponseBytes(req.Credential)
	if err != nil {
		return "", errMalformedAssertionResponse
	}

	credential, err := wa.ValidateLogin(user, c.Session, parsed)
	if err != nil {
		return "", errPhrasePasskeyInvalid
	}

	if credential.Authenticator.CloneWarning {
		return "", errClonedAuthenticator
	}

	now := time.Now().UTC().Format(time.RFC3339)
	id := encodeCredentialID(credential.ID)
	if err := s.UpdateCredentialUsage(r.Context(), id, credential.Authenticator.SignCount, now); err != nil {
		return "", serverFault{fmt.Errorf("update credential usage: %w", err)}
	}

	return id, nil
}

// checkPhraseBegin refuses a verifier that isn't a key. An account with no
// escrowed identity may begin: its replacement makes the identity.
func checkPhraseBegin(req PhraseReplaceBeginRequest) (int, error) {
	if _, err := decodeVerifier(req.RecoveryVerifier); err != nil {
		return http.StatusBadRequest, err
	}

	return http.StatusOK, nil
}

// writeStatusError answers a 500 with the generic internal error and anything
// else with the error's own text.
func writeStatusError(w http.ResponseWriter, r *http.Request, status int, err error) {
	if status == http.StatusInternalServerError {
		writeInternalError(w, r, err)

		return
	}

	writeError(w, r, status, err.Error())
}

// serverFault marks an error that is the server's doing, so it answers 500
// instead of a 400 that echoes internal text.
type serverFault struct{ err error }

func (e serverFault) Error() string { return e.err.Error() }

func (e serverFault) Unwrap() error { return e.err }

func writeReplaceError(w http.ResponseWriter, r *http.Request, err error) {
	if _, ok := errors.AsType[serverFault](err); ok {
		writeInternalError(w, r, err)

		return
	}

	writeError(w, r, http.StatusBadRequest, err.Error())
}

// wrapStore adds context to a store error and passes nil through.
func wrapStore(what string, err error) error {
	if err != nil {
		return fmt.Errorf("%s: %w", what, err)
	}

	return nil
}
