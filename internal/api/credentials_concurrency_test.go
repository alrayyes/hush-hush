package api_test

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/require"
)

// Two passkeys deleted at the same moment must not leave none: an account with
// no passkey accepts an anonymous registration again (alrayyes/hush-hush#1173).
func TestConcurrentDeletesLeaveOnePasskey(t *testing.T) {
	t.Parallel()

	for range 25 {
		// A file, because every pooled connection to ":memory:" is its own database.
		s, err := store.Open(filepath.Join(t.TempDir(), "hush.db"))
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, s.Close()) })

		mux := hushhush.NewMux(s, testPublicURL, testWebBuild(), testVersion)
		sessValue, csrfValue, _ := registerTwoCredentials(t, mux)

		creds, err := s.ListCredentials(t.Context())
		require.NoError(t, err)
		require.Len(t, creds, 2)

		codes := make([]int, len(creds))
		start := make(chan struct{})

		var wg sync.WaitGroup

		for i, c := range creds {
			req := httptest.NewRequest(http.MethodDelete, "/credentials/"+c.ID, nil)
			req.AddCookie(&http.Cookie{Name: "session", Value: sessValue}) //nolint:gosec // request-side cookie, no response attributes to set
			req.Header.Set("X-CSRF-Token", csrfValue)

			wg.Go(func() {
				<-start

				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, req)
				codes[i] = rec.Code
			})
		}

		close(start)
		wg.Wait()

		require.ElementsMatch(t, []int{http.StatusNoContent, http.StatusConflict}, codes)

		left, err := s.ListCredentials(t.Context())
		require.NoError(t, err)
		require.Len(t, left, 1)
	}
}
