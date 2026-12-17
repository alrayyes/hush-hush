package api_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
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

// GET /objects?tag=a&tag=b keeps the objects carrying both.
func TestMCPListFiltersByEveryTagGiven(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	token := issueToken(t, s)

	for slug, tags := range map[string][]string{"tagged_both": {"a", "b"}, "tagged_one": {"a"}} {
		created := callTool(t, mux, token, "inject", map[string]any{"slug": slug, "value": sealedFixture, "tags": tags})
		require.False(t, created.IsError, "content: %+v", created.Content)
	}

	listed := callTool(t, mux, token, "list", map[string]any{"tag": []string{"a", "b"}})
	require.False(t, listed.IsError, "content: %+v", listed.Content)
	require.Contains(t, string(listed.StructuredContent), "tagged_both")
	require.NotContains(t, string(listed.StructuredContent), "tagged_one")
}

func TestMCPListRefusesWhatGetObjectsDoes(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	token := issueToken(t, s)

	for name, args := range map[string]map[string]any{
		"long slug":     {"slug": strings.Repeat("s", 129)},
		"long used_by":  {"used_by": strings.Repeat("u", 129)},
		"too many tags": {"tag": strings.Split(strings.Repeat("a,", 10)+"b", ",")},
	} {
		result := callTool(t, mux, token, "list", args)
		require.True(t, result.IsError, name)
	}
}
