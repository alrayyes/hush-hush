package api_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/require"
)

// meetingStore holds every ListCredentials caller until two have read, so a
// handler that counts passkeys before deleting one is caught every time
// instead of when the scheduler happens to interleave it.
type meetingStore struct {
	*store.Store

	armed   atomic.Bool
	readers sync.WaitGroup
}

func (m *meetingStore) ListCredentials(ctx context.Context) ([]store.Credential, error) {
	creds, err := m.Store.ListCredentials(ctx)
	if m.armed.Load() {
		m.readers.Done()
		m.readers.Wait()
	}

	return creds, err //nolint:wrapcheck // passed through untouched
}

// Two passkeys deleted at the same moment must not leave none: an account with
// no passkey accepts an anonymous registration again (alrayyes/hush-hush#1173).
func TestConcurrentDeletesLeaveOnePasskey(t *testing.T) {
	t.Parallel()

	// A file, because every pooled connection to ":memory:" is its own database.
	s, err := store.Open(filepath.Join(t.TempDir(), "hush.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })

	m := &meetingStore{Store: s}
	m.readers.Add(2)

	mux := hushhush.NewMux(m, testPublicURL, testWebBuild(), testVersion)
	sessValue, csrfValue, _ := registerTwoCredentials(t, mux)

	creds, err := s.ListCredentials(t.Context())
	require.NoError(t, err)
	require.Len(t, creds, 2)

	m.armed.Store(true)

	codes := make([]int, len(creds))

	var wg sync.WaitGroup

	for i, c := range creds {
		req := httptest.NewRequest(http.MethodDelete, "/credentials/"+c.ID, nil)
		req.AddCookie(&http.Cookie{Name: "session", Value: sessValue}) //nolint:gosec // request-side cookie, no response attributes to set
		req.Header.Set("X-CSRF-Token", csrfValue)

		wg.Go(func() {
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			codes[i] = rec.Code
		})
	}

	wg.Wait()

	require.ElementsMatch(t, []int{http.StatusNoContent, http.StatusConflict}, codes)

	left, err := s.ListCredentials(t.Context())
	require.NoError(t, err)
	require.Len(t, left, 1)
}
