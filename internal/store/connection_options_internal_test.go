package store

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"
)

var errDiskIO = errors.New("disk I/O error (6410)")

// SQLite builds DISTINCT and ORDER BY in a temporary b-tree. Its default keeps
// that on disk, and with no writable temp directory (a read-only container)
// the query fails with disk I/O error 6410, SQLITE_IOERR_GETTEMPPATH. That
// took the audit log page down on prod (alrayyes/hush-hush#1130). In memory
// the query no longer depends on the directory. Each pooled connection has to
// say so itself, so this opens two.
func TestEveryConnectionKeepsTemporaryDataInMemory(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", withConnectionOptions(":memory:"))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })

	ctx := context.Background()

	first, err := db.Conn(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = first.Close() })

	second, err := db.Conn(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = second.Close() })

	for _, conn := range []*sql.Conn{first, second} {
		var mode int
		require.NoError(t, conn.QueryRowContext(ctx, `PRAGMA temp_store`).Scan(&mode))
		require.Equal(t, 2, mode, "2 is MEMORY")
	}
}

func TestExplainSQLiteErrorSaysWhatToDoAboutNoTempDir(t *testing.T) {
	t.Parallel()

	err := explainSQLiteError(errDiskIO)

	require.ErrorIs(t, err, errNoTempDir)
	require.ErrorContains(t, err, "disk I/O error (6410)", "the driver's own text stays")
}

func TestExplainSQLiteErrorLeavesOtherErrorsAlone(t *testing.T) {
	t.Parallel()

	require.Equal(t, errLocked, explainSQLiteError(errLocked))
	require.NoError(t, explainSQLiteError(nil))
}
