package api_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

var auditLogPaths = []string{"/audit-log", "/audit-log/filter-options"}

func TestAuditLogWithoutACredentialIsUnauthorized(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	_, consumerToken, err := s.CreateConsumerToken(t.Context(), "homelab/vps-docker", "reader", time.Hour)
	require.NoError(t, err)

	for _, path := range auditLogPaths {
		for name, authorization := range map[string]string{"no credential": "", "consumer token": "Bearer " + consumerToken} {
			req := httptest.NewRequest(http.MethodGet, path, nil)
			if authorization != "" {
				req.Header.Set("Authorization", authorization)
			}

			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)

			require.Equal(t, http.StatusUnauthorized, rec.Code, "%s with %s", path, name)
		}
	}
}

func TestAuditLogWithASessionOrBearerTokenSucceeds(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	sessionCookie := seedSession(t, s)

	for _, path := range auditLogPaths {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.AddCookie(sessionCookie)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		require.Equal(t, http.StatusOK, rec.Code, "%s with a session", path)

		req = httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		require.Equal(t, http.StatusOK, rec.Code, "%s with a bearer token", path)
	}
}
