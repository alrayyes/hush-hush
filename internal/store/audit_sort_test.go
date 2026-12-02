package store_test

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/require"
)

// seedSortable writes entries whose object, action and actor orders all differ
// from the order they were written in, with ties on every column.
func seedSortable(t *testing.T) *store.Store {
	t.Helper()

	// A file, not ":memory:": the parallel subtests open more than one
	// connection, and each in-memory connection is a database of its own.
	s, err := store.Open(filepath.Join(t.TempDir(), "audit.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })

	for _, e := range []struct {
		object             string
		action             store.AuditAction
		actorType, actorID string
	}{
		{"c", store.AuditActionRead, "token", "t2"},
		{"a", store.AuditActionDelete, "", ""},
		{"b", store.AuditActionRead, "session", "admin"},
		{"c", store.AuditActionCreate, "consumer_token", "k1"},
		{"a", store.AuditActionUpdate, "token", "t1"},
		{"b", store.AuditActionCreate, "", ""},
		{"a", store.AuditActionRead, "token", "t1"},
	} {
		require.NoError(t, s.RecordAuditLog(context.Background(), e.object, e.action, "", "203.0.113.1", e.actorType, e.actorID))
	}

	return s
}

func entryIDs(entries []store.AuditLogEntry) []int64 {
	ids := make([]int64, 0, len(entries))
	for _, e := range entries {
		ids = append(ids, e.ID)
	}

	return ids
}

// Entries that tie on the column stay in id order, in the direction asked for.
// The actor column sorts by the label the log shows: admin, consumer-token:…,
// none, token:….
func TestQueryAuditLogSortsTheWholeLogByAColumn(t *testing.T) {
	t.Parallel()

	s := seedSortable(t)

	for _, tc := range []struct {
		sort store.AuditSort
		asc  []int64
	}{
		{store.AuditSortObjectID, []int64{2, 5, 7, 3, 6, 1, 4}},
		{store.AuditSortAction, []int64{4, 6, 2, 1, 3, 7, 5}},
		{store.AuditSortActor, []int64{3, 4, 2, 6, 5, 7, 1}},
	} {
		for _, desc := range []bool{false, true} {
			want := tc.asc
			if desc {
				want = reversed(want)
			}

			t.Run(fmt.Sprintf("%s desc=%t", tc.sort, desc), func(t *testing.T) {
				t.Parallel()

				all, err := s.QueryAuditLog(context.Background(), store.AuditLogFilter{Sort: tc.sort, Desc: desc})
				require.NoError(t, err)
				require.Equal(t, want, entryIDs(all))

				// Reading it two at a time gives the same order, with nothing
				// repeated or skipped, ties across a page boundary included.
				var (
					paged  []int64
					cursor int64
				)

				for {
					page, err := s.QueryAuditLog(context.Background(), store.AuditLogFilter{Sort: tc.sort, Desc: desc, Cursor: cursor, Limit: 2})
					require.NoError(t, err)

					if len(page) == 0 {
						break
					}

					paged = append(paged, entryIDs(page)...)
					cursor = page[len(page)-1].ID
					require.LessOrEqual(t, len(paged), len(want), "paging doesn't end")
				}

				require.Equal(t, want, paged)
			})
		}
	}
}

func reversed(ids []int64) []int64 {
	out := make([]int64, len(ids))
	for i, id := range ids {
		out[len(ids)-1-i] = id
	}

	return out
}

func TestQueryAuditLogCursorFollowsTheIDOrderWithNoSort(t *testing.T) {
	t.Parallel()

	s := seedSortable(t)
	ctx := context.Background()

	asc, err := s.QueryAuditLog(ctx, store.AuditLogFilter{Cursor: 5})
	require.NoError(t, err)
	require.Equal(t, []int64{6, 7}, entryIDs(asc))

	desc, err := s.QueryAuditLog(ctx, store.AuditLogFilter{Cursor: 3, Desc: true})
	require.NoError(t, err)
	require.Equal(t, []int64{2, 1}, entryIDs(desc))
}

func TestQueryAuditLogSortedPagesKeepTheFilters(t *testing.T) {
	t.Parallel()

	s := seedSortable(t)

	page, err := s.QueryAuditLog(context.Background(), store.AuditLogFilter{Sort: store.AuditSortAction, ObjectID: "a", Cursor: 2})
	require.NoError(t, err)
	require.Equal(t, []int64{7, 5}, entryIDs(page))
}

func TestQueryAuditLogRefusesACursorThatNamesNoEntry(t *testing.T) {
	t.Parallel()

	s := seedSortable(t)

	_, err := s.QueryAuditLog(context.Background(), store.AuditLogFilter{Sort: store.AuditSortObjectID, Cursor: 99})
	require.ErrorIs(t, err, store.ErrUnknownAuditCursor)
}
