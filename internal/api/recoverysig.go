package api

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
)

// The messages a recovery verifier signs carry a label that names the step, so a
// signature made for one step can't be replayed at another (ADR 44).
const labelRegisterEscrow = "register-escrow-v1"

var (
	errRecoveryFieldsIncomplete = errors.New("recovery_verifier, recovery_signature and recovery_wrapped_identity go together")
	errRecoveryVerifierInvalid  = errors.New("recovery_verifier is not an Ed25519 public key")
	errRecoverySignatureInvalid = errors.New("recovery_signature does not match the registration")
)

// lengthPrefixed joins fields so no two different lists give the same bytes:
// each is four bytes of big-endian length, then the field.
func lengthPrefixed(parts ...[]byte) []byte {
	var out []byte

	for _, p := range parts {
		out = binary.BigEndian.AppendUint32(out, uint32(len(p))) //nolint:gosec // fields are capped far below 4 GiB

		out = append(out, p...)
	}

	return out
}

// escrowMessage is what the verifier signs on a first registration: the label,
// the registration challenge, and a hash of the three fields stored with it.
func escrowMessage(challenge, publicKey, wrapped, verifier string) []byte {
	fields := sha256.Sum256(lengthPrefixed([]byte(publicKey), []byte(wrapped), []byte(verifier)))

	return lengthPrefixed([]byte(labelRegisterEscrow), []byte(challenge), fields[:])
}

// verifyRecoveryEscrow checks the recovery fields of a registration. A request
// with none of them passes, which is a registration that brings no identity; a
// wrapped identity needs a verifier and a signature from it over this
// registration's challenge.
func verifyRecoveryEscrow(req RegistrationFinishRequest, challenge string) error {
	if req.RecoveryVerifier == "" && req.RecoverySignature == "" && req.RecoveryWrappedIdentity == "" {
		return nil
	}

	if req.RecoveryVerifier == "" || req.RecoverySignature == "" || req.RecoveryWrappedIdentity == "" || req.PublicKey == "" {
		return errRecoveryFieldsIncomplete
	}

	key, err := base64.StdEncoding.DecodeString(req.RecoveryVerifier)
	if err != nil || len(key) != ed25519.PublicKeySize {
		return errRecoveryVerifierInvalid
	}

	sig, err := base64.StdEncoding.DecodeString(req.RecoverySignature)
	if err != nil || !ed25519.Verify(key, escrowMessage(challenge, req.PublicKey, req.RecoveryWrappedIdentity, req.RecoveryVerifier), sig) {
		return errRecoverySignatureInvalid
	}

	return nil
}
