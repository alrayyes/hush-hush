package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/stretchr/testify/require"
)

func TestGetObjectUsedByReturnsRecordedConsumers(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	require.NoError(t, s.CreateObject(context.Background(), "mattermost_deploy_webhook", []byte("v"), []string{"homelab/vps-docker"}, "", ""))

	req := usedByRequest("mattermost_deploy_webhook", issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)

	var body hushhush.UsedBy
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Equal(t, []string{"homelab/vps-docker"}, body.UsedBy)
}

func TestGetObjectUsedByUnknownIDReturnsNotFound(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	req := usedByRequest("nope", issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusNotFound, rec.Code)
}

// A known name and an unknown one answer alike, so neither can be probed for.
func TestGetObjectUsedByWithNoCredentialIsUnauthorized(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	require.NoError(t, s.CreateObject(context.Background(), "known", []byte("v"), []string{"homelab"}, "", ""))

	for _, slug := range []string{"known", "nope"} {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, usedByRequest(slug, ""))

		require.Equal(t, http.StatusUnauthorized, rec.Code, slug)
	}
}

func TestGetObjectUsedByWithConsumerTokenInScopeReturnsRecordedConsumers(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	require.NoError(t, s.CreateObject(context.Background(), "scoped", []byte("v"), []string{"homelab"}, "", ""))

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, usedByRequest("scoped", issueConsumerToken(t, s, "homelab")))

	require.Equal(t, http.StatusOK, rec.Code)

	var body hushhush.UsedBy
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Equal(t, []string{"homelab"}, body.UsedBy)
}

func TestGetObjectUsedByWithInvalidTokenIsUnauthorized(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	require.NoError(t, s.CreateObject(context.Background(), "known", []byte("v"), []string{"homelab"}, "", ""))

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, usedByRequest("known", "not-a-real-token"))

	require.Equal(t, http.StatusUnauthorized, rec.Code)
}

func TestGetObjectUsedByWithConsumerTokenOutOfScopeIsNotFound(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	require.NoError(t, s.CreateObject(context.Background(), "scoped", []byte("v"), []string{"homelab"}, "", ""))

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, usedByRequest("scoped", issueConsumerToken(t, s, "vps-docker")))

	require.Equal(t, http.StatusNotFound, rec.Code)
}

func usedByRequest(slug, token string) *http.Request {
	req := httptest.NewRequest(http.MethodGet, "/objects/"+slug+"/used-by", nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}

	return req
}
