package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/require"
)

// seedAuditObjects records one entry per object, in the order given, so entry
// ids count up from 1.
func seedAuditObjects(t *testing.T, objects ...string) func(*store.Store) {
	t.Helper()

	return func(s *store.Store) {
		for _, object := range objects {
			require.NoError(t, s.RecordAuditLog(context.Background(), object, store.AuditActionCreate, "", "203.0.113.1", "", ""))
		}
	}
}

func TestQueryAuditLogSortsByAColumnAndPagesWithACursor(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	seedAuditObjects(t, "c", "a", "b", "a")(s)

	token := issueToken(t, s)
	ids := func(target string) []int64 {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		mux.ServeHTTP(rec, req)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

		var entries []hushhush.AuditLogEntry
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entries))

		out := make([]int64, 0, len(entries))
		for _, e := range entries {
			out = append(out, e.ID)
		}

		return out
	}

	require.Equal(t, []int64{2, 4}, ids("/audit-log?sort=object_id&limit=2"))
	require.Equal(t, []int64{3, 1}, ids("/audit-log?sort=object_id&limit=2&cursor=4"))
	require.Equal(t, []int64{1, 3}, ids("/audit-log?sort=object_id&order=desc&limit=2"))
	require.Equal(t, []int64{4, 2}, ids("/audit-log?sort=object_id&order=desc&limit=2&cursor=3"))
	require.Equal(t, []int64{3, 4}, ids("/audit-log?cursor=2"))
}

func TestQueryAuditLogRefusesABadSortOrCursor(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	seedAuditObjects(t, "a")(s)

	token := issueToken(t, s)

	for query, want := range map[string]string{
		"sort=ip":                    "sort must be",
		"cursor=0":                   "cursor must be",
		"cursor=-1":                  "cursor must be",
		"cursor=next":                "cursor must be",
		"sort=object_id&cursor=9999": "cursor names no audit log entry",
	} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/audit-log?"+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		mux.ServeHTTP(rec, req)

		require.Equal(t, http.StatusBadRequest, rec.Code, query)
		require.Contains(t, rec.Body.String(), want, query)
	}
}

func TestMCPAuditLogSortsByAColumnAndPagesWithACursor(t *testing.T) {
	t.Parallel()

	seed := seedAuditObjects(t, "c", "a", "b", "a")

	first, result := mcpAuditLogSeeded(t, seed, map[string]any{"sort": "object_id", "order": "desc", "limit": 2})
	require.False(t, result.IsError, "content: %+v", result.Content)
	require.Equal(t, []string{"c", "b"}, []string{first[0].ObjectID, first[1].ObjectID})

	next, result := mcpAuditLogSeeded(t, seed, map[string]any{"sort": "object_id", "order": "desc", "limit": 2, "cursor": first[1].ID})
	require.False(t, result.IsError, "content: %+v", result.Content)
	require.Equal(t, []string{"a", "a"}, []string{next[0].ObjectID, next[1].ObjectID})
}

func TestMCPAuditLogRefusesABadSortOrCursor(t *testing.T) {
	t.Parallel()

	for want, args := range map[string]map[string]any{
		"sort must be":                    {"sort": "ip"},
		"cursor must be":                  {"cursor": 0},
		"cursor names no audit log entry": {"sort": "action", "cursor": 9999},
	} {
		_, result := mcpAuditLogSeeded(t, seedAuditRows(1), args)
		require.True(t, result.IsError, want)
		require.Contains(t, result.Content[0].Text, want)
	}
}
