package store

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// The log only grows, so a sorted page has to come off an index rather than a
// sort of every row.
func TestSortedAuditQueriesReadAnIndex(t *testing.T) {
	t.Parallel()

	s, err := Open(filepath.Join(t.TempDir(), "audit.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })

	value := "token:t1"

	for _, tc := range []struct {
		sort   AuditSort
		desc   bool
		cursor *string
		plan   string
	}{
		{AuditSortObjectID, false, nil, "SCAN"},
		{AuditSortAction, false, nil, "SCAN"},
		{AuditSortActor, false, nil, "SCAN"},
		// A later page starts at the cursor in the index.
		{AuditSortObjectID, false, &value, "SEARCH"},
		{AuditSortAction, true, &value, "SEARCH"},
		{AuditSortActor, false, &value, "SEARCH"},
		{AuditSortActor, true, &value, "SEARCH"},
	} {
		filter := AuditLogFilter{Sort: tc.sort, Desc: tc.desc, Limit: 50}
		if tc.cursor != nil {
			filter.Cursor = 5
		}

		query, args := buildAuditLogQuery(filter, tc.cursor)

		joined := queryPlan(t, s, query, args)
		require.Contains(t, joined, "USING INDEX", tc.sort)
		require.Contains(t, joined, tc.plan, tc.sort)
		require.NotContains(t, joined, "TEMP B-TREE", tc.sort)
	}
}

// A listing runs this twice per object, so it has to stay inside one name's
// entries. An index on action alone looks just as good to SQLite, and walks
// every entry of that action.
func TestLatestActorReadsOneNamesEntries(t *testing.T) {
	t.Parallel()

	s, err := Open(filepath.Join(t.TempDir(), "audit.db"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })

	plan := queryPlan(t, s, latestActorQuery, []any{"name", string(AuditActionUpdate), 0})
	require.Contains(t, plan, "idx_audit_log_object_id")
}

func queryPlan(t *testing.T, s *Store, query string, args []any) string {
	t.Helper()

	rows, err := s.db.QueryContext(context.Background(), "EXPLAIN QUERY PLAN "+query, args...)
	require.NoError(t, err)

	defer func() { require.NoError(t, rows.Close()) }()

	var plan []string

	for rows.Next() {
		var (
			id, parent, unused int
			detail             string
		)

		require.NoError(t, rows.Scan(&id, &parent, &unused, &detail))
		plan = append(plan, detail)
	}

	require.NoError(t, rows.Err())

	return strings.Join(plan, "; ")
}
