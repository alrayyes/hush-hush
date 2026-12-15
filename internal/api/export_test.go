package api

import "time"

// Exposed to the external test package (api_test) so it can exercise the
// unexported ciphertext check directly, the usual way to test an internal
// function without moving the tests into the package.
var (
	ValidateAgeCiphertext = validateAgeCiphertext
	ErrNotAnAgeFile       = errNotAnAgeFile
	ErrNoRecipients       = errNoRecipients
)

// WithRecoveryClock fixes the clock recovery ids expire by, so a test can
// outwait the two minutes without sleeping.
func WithRecoveryClock(now func() time.Time) MuxOption {
	return func(o *muxOptions) { o.now = now }
}
