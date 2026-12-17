package api_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestMCPListReturnsWhatGetObjectsDoes(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	token := issueToken(t, s)

	created := callTool(t, mux, token, "inject", map[string]any{"slug": "parity_list", "value": sealedFixture})
	require.False(t, created.IsError, "content: %+v", created.Content)

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/objects", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)
	require.Contains(t, rec.Body.String(), `"created_by"`)

	listed := callTool(t, mux, token, "list", map[string]any{})
	require.False(t, listed.IsError, "content: %+v", listed.Content)
	require.JSONEq(t, rec.Body.String(), string(listed.StructuredContent))
}
