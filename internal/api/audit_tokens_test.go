package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/require"
)

// Every token action the owner takes writes one audit row naming the action,
// the token and the signed-in actor, and never the secret.

type tokenAuditFixture struct {
	mux  http.Handler
	s    *store.Store
	sess store.Session
	c    *http.Cookie
}

func newTokenAuditFixture(t *testing.T) tokenAuditFixture {
	t.Helper()

	mux, s := newTestMux(t)
	cookie := seedSession(t, s)
	sess, err := s.GetSession(t.Context(), cookie.Value)
	require.NoError(t, err)

	return tokenAuditFixture{mux: mux, s: s, sess: sess, c: cookie}
}

func (f tokenAuditFixture) do(t *testing.T, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()

	var raw []byte
	if body != "" {
		raw = []byte(body)
	}

	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, tokenRequest(t, method, path, raw, f.c, f.sess.CSRFToken, true))

	return rec
}

// entries returns the audit rows about one token id, oldest first.
func (f tokenAuditFixture) entries(t *testing.T, id string) []hushhush.AuditLogEntry {
	t.Helper()

	req := httptest.NewRequest(http.MethodGet, "/audit-log?object_id="+id+"&limit=100", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, f.s))

	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var got []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))

	return got
}

func actionsOf(entries []hushhush.AuditLogEntry) []string {
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		out = append(out, e.Action)
	}

	return out
}

func TestIssuingATokenIsAudited(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)

	rec := f.do(t, http.MethodPost, "/tokens", `{"description":"ci"}`)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var got hushhush.TokenWithValue
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))

	entries := f.entries(t, got.ID)
	require.Equal(t, []string{"token_create"}, actionsOf(entries))
	require.Equal(t, "session", entries[0].ActorType)
}

func TestIssuingAConsumerTokenIsAudited(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)

	rec := f.do(t, http.MethodPost, "/consumer-tokens", `{"consumer":"ci","description":"d"}`)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var got hushhush.ConsumerTokenWithValue
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))

	require.Equal(t, []string{"token_create"}, actionsOf(f.entries(t, got.ID)))
}

func TestRotatingATokenIsAudited(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)
	wt, _, err := f.s.CreateWriteToken(t.Context(), "ci", time.Hour, "admin")
	require.NoError(t, err)

	rec := f.do(t, http.MethodPost, "/tokens/"+wt.ID+"/rotate", `{}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	require.Equal(t, []string{"token_rotate"}, actionsOf(f.entries(t, wt.ID)))
}

func TestExtendingATokenIsAudited(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)
	wt, _, err := f.s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)

	rec := f.do(t, http.MethodPost, "/tokens/"+wt.ID+"/extend", `{"ttl_seconds":5184000}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	require.Equal(t, []string{"token_extend"}, actionsOf(f.entries(t, wt.ID)))
}

func TestRevokingATokenIsAudited(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)
	wt, _, err := f.s.CreateWriteToken(t.Context(), "ci", time.Hour, "admin")
	require.NoError(t, err)

	require.Equal(t, http.StatusNoContent, f.do(t, http.MethodDelete, "/tokens/"+wt.ID, "").Code)

	require.Equal(t, []string{"token_revoke"}, actionsOf(f.entries(t, wt.ID)))
}

func TestPurgingATokenIsAudited(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)
	wt, _, err := f.s.CreateWriteToken(t.Context(), "ci", time.Hour, "admin")
	require.NoError(t, err)
	require.NoError(t, f.s.RevokeWriteToken(t.Context(), wt.ID))

	require.Equal(t, http.StatusNoContent, f.do(t, http.MethodDelete, "/tokens/"+wt.ID+"/purge", "").Code)

	require.Equal(t, []string{"token_purge"}, actionsOf(f.entries(t, wt.ID)))
}

func TestAFailedTokenActionWritesNoRow(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)
	wt, _, err := f.s.CreateWriteToken(t.Context(), "ci", time.Hour, "admin")
	require.NoError(t, err)

	// Purging a live token is refused with 409.
	require.Equal(t, http.StatusConflict, f.do(t, http.MethodDelete, "/tokens/"+wt.ID+"/purge", "").Code)

	require.Empty(t, f.entries(t, wt.ID))
}

func TestATokenAuditRowCarriesNoSecret(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)

	rec := f.do(t, http.MethodPost, "/tokens", `{"description":"ci"}`)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var got hushhush.TokenWithValue
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))

	raw, err := json.Marshal(f.entries(t, got.ID))
	require.NoError(t, err)
	require.NotContains(t, string(raw), got.Value)
}

func TestMCPConsumerTokenToolsAreAudited(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	bearer := issueToken(t, s)

	var created mcpConsumerToken

	res := callTool(t, mux, bearer, "create_consumer_token", map[string]any{"consumer": "ci"})
	require.False(t, res.IsError)
	require.NoError(t, json.Unmarshal(res.StructuredContent, &created))

	for _, tool := range []string{"rotate_consumer_token", "revoke_consumer_token", "purge_consumer_token"} {
		require.False(t, callTool(t, mux, bearer, tool, map[string]any{"id": created.ID}).IsError, tool)
	}

	f := tokenAuditFixture{mux: mux, s: s}

	got := f.entries(t, created.ID)
	require.ElementsMatch(t, []string{"token_create", "token_rotate", "token_revoke", "token_purge"}, actionsOf(got))
	require.Equal(t, "token", got[0].ActorType, "an MCP call by a write token is attributed to that token")
}

func TestAnAuditRowWrittenByTheCLIIsServed(t *testing.T) {
	t.Parallel()

	f := newTokenAuditFixture(t)
	require.NoError(t, f.s.RecordAuditLog(t.Context(), "tok-1", store.AuditActionTokenCreate, "", "", "cli", ""))

	got := f.entries(t, "tok-1")
	require.Len(t, got, 1)
	require.Equal(t, "cli", got[0].ActorType)
}
