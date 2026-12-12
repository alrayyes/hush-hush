package api_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/stretchr/testify/require"
)

func TestQueryAuditLogReturnsAllEntriesOldestFirst(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	require.NoError(t, s.RecordAuditLog(ctx, "a", "create", "", "203.0.113.1", "", ""))
	require.NoError(t, s.RecordAuditLog(ctx, "b", "read", "", "203.0.113.2", "", ""))

	req := httptest.NewRequest(http.MethodGet, "/audit-log", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)

	var entries []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entries))
	require.Len(t, entries, 2)
	require.Equal(t, "a", entries[0].ObjectID)
	require.Equal(t, "b", entries[1].ObjectID)
}

func TestQueryAuditLogFiltersByObjectID(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	require.NoError(t, s.RecordAuditLog(ctx, "a", "create", "", "203.0.113.1", "", ""))
	require.NoError(t, s.RecordAuditLog(ctx, "b", "create", "", "203.0.113.2", "", ""))

	req := httptest.NewRequest(http.MethodGet, "/audit-log?object_id=a", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	var entries []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entries))
	require.Len(t, entries, 1)
	require.Equal(t, "a", entries[0].ObjectID)
}

func TestQueryAuditLogMalformedFromIsRejected(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/audit-log?from=not-a-time", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusBadRequest, rec.Code)
}

func TestQueryAuditLogLimitCapsResultCount(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	require.NoError(t, s.RecordAuditLog(ctx, "a", "create", "", "203.0.113.1", "", ""))
	require.NoError(t, s.RecordAuditLog(ctx, "b", "create", "", "203.0.113.2", "", ""))

	req := httptest.NewRequest(http.MethodGet, "/audit-log?limit=1", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	var entries []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entries))
	require.Len(t, entries, 1)
	require.Equal(t, "a", entries[0].ObjectID)
}

func TestQueryAuditLogAfterAdvancesThePage(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	require.NoError(t, s.RecordAuditLog(ctx, "a", "create", "", "203.0.113.1", "", ""))
	require.NoError(t, s.RecordAuditLog(ctx, "b", "create", "", "203.0.113.2", "", ""))

	first := httptest.NewRequest(http.MethodGet, "/audit-log?limit=1", nil)
	first.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	firstRec := httptest.NewRecorder()
	mux.ServeHTTP(firstRec, first)

	var firstPage []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(firstRec.Body.Bytes(), &firstPage))
	require.Len(t, firstPage, 1)

	second := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/audit-log?after=%d", firstPage[0].ID), nil)
	second.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	secondRec := httptest.NewRecorder()
	mux.ServeHTTP(secondRec, second)

	var secondPage []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(secondRec.Body.Bytes(), &secondPage))
	require.Len(t, secondPage, 1)
	require.Equal(t, "b", secondPage[0].ObjectID)
}

func TestQueryAuditLogOrderDescReturnsTheNewestEntriesFirst(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	for range 4 {
		require.NoError(t, s.RecordAuditLog(ctx, "x", "read", "", "203.0.113.1", "", ""))
	}

	req := httptest.NewRequest(http.MethodGet, "/audit-log?object_id=x&order=desc&limit=3", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)

	var entries []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entries))
	require.Len(t, entries, 3)
	require.Greater(t, entries[0].ID, entries[1].ID)
	require.Greater(t, entries[1].ID, entries[2].ID)
	require.EqualValues(t, 4, entries[0].ID)
}

func TestQueryAuditLogOrderAscIsTheDefaultSpelledOut(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	require.NoError(t, s.RecordAuditLog(ctx, "a", "create", "", "203.0.113.1", "", ""))
	require.NoError(t, s.RecordAuditLog(ctx, "b", "create", "", "203.0.113.2", "", ""))

	req := httptest.NewRequest(http.MethodGet, "/audit-log?order=asc", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	var entries []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entries))
	require.Equal(t, "a", entries[0].ObjectID)
}

func TestQueryAuditLogInvalidOrderIsRejected(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/audit-log?order=sideways", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusBadRequest, rec.Code)
}

func TestQueryAuditLogMalformedAfterIsRejected(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/audit-log?after=not-a-number", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusBadRequest, rec.Code)
}

func TestQueryAuditLogLimitOutOfRangeIsRejected(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/audit-log?limit=501", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusBadRequest, rec.Code)
}

func TestQueryAuditLogFilterOptionsReturnsDistinctValues(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	require.NoError(t, s.RecordAuditLog(ctx, "a", "read", "", "203.0.113.1", "", ""))
	require.NoError(t, s.RecordAuditLog(ctx, "a", "update", "homelab/vps-docker", "203.0.113.2", "session", "admin"))

	req := httptest.NewRequest(http.MethodGet, "/audit-log/filter-options", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var body hushhush.AuditLogFilterOptions
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Equal(t, []string{"a"}, body.ObjectIDs)
	require.Equal(t, []string{"homelab/vps-docker"}, body.Callers)
	require.ElementsMatch(t, []hushhush.AuditActorOption{
		{Value: "none", Label: "none"},
		{Value: "admin", Label: "admin"},
	}, body.Actors)
}

func TestQueryAuditLogFilterOptionsOnAFreshLogReturnsEmptyArrays(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	req := httptest.NewRequest(http.MethodGet, "/audit-log/filter-options", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)
	require.JSONEq(t, `{"object_ids":[],"actors":[],"callers":[]}`, rec.Body.String())
}

func TestQueryAuditLogWithActorNoneMatchesUnauthenticatedReads(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	require.NoError(t, s.RecordAuditLog(ctx, "a", "read", "", "203.0.113.1", "", ""))
	require.NoError(t, s.RecordAuditLog(ctx, "b", "create", "", "203.0.113.2", "session", "admin"))

	req := httptest.NewRequest(http.MethodGet, "/audit-log?actor=none", nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	var entries []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entries))
	require.Len(t, entries, 1)
	require.Equal(t, "a", entries[0].ObjectID)
}

func TestQueryAuditLogBeforePagesNewestFirstPastTheFirstPage(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()
	for range 5 {
		require.NoError(t, s.RecordAuditLog(ctx, "x", "read", "", "203.0.113.1", "", ""))
	}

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

	require.Equal(t, []int64{5, 4}, ids("/audit-log?order=desc&limit=2"))
	require.Equal(t, []int64{3, 2}, ids("/audit-log?order=desc&limit=2&before=4"))
	require.Equal(t, []int64{1}, ids("/audit-log?order=desc&limit=2&before=2"))
	require.Equal(t, []int64{2, 3}, ids("/audit-log?after=1&before=4"))
}

func TestQueryAuditLogMalformedBeforeIsRejected(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	for _, before := range []string{"0", "-1", "not-a-number"} {
		req := httptest.NewRequest(http.MethodGet, "/audit-log?before="+before, nil)
		req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)

		require.Equal(t, http.StatusBadRequest, rec.Code, before)
	}
}

func TestQueryAuditLogReportsTotalMatchingTheFilters(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ctx := context.Background()

	for _, object := range []string{"a", "a", "a", "b"} {
		require.NoError(t, s.RecordAuditLog(ctx, object, "read", "", "203.0.113.1", "", ""))
	}

	token := issueToken(t, s)

	for query, want := range map[string]string{
		"":                                       "4",
		"?limit=1":                               "4",
		"?object_id=a":                           "3",
		"?object_id=a&limit=1&cursor=1":          "3",
		"?object_id=a&after=2":                   "3",
		"?object_id=a&order=desc&before=2":       "3",
		"?object_id=a&sort=action&cursor=2":      "3",
		"?object_id=missing":                     "0",
		"?object_id=a&from=2999-01-01T00:00:00Z": "0",
	} {
		req := httptest.NewRequest(http.MethodGet, "/audit-log"+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)

		require.Equal(t, http.StatusOK, rec.Code, query)
		require.Equal(t, want, rec.Header().Get("X-Total-Count"), query)
	}
}
