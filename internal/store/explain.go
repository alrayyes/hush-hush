package store

import (
	"errors"
	"fmt"
	"strings"
)

// errNoTempDir is what SQLite's disk I/O error 6410 means in practice.
var errNoTempDir = errors.New("SQLite found no writable temp directory (SQLITE_IOERR_GETTEMPPATH): give the process a writable TMPDIR or a tmpfs on /tmp")

// explainSQLiteError adds what an operator needs to act on to errors whose
// driver text alone doesn't say. Anything else comes back unchanged.
func explainSQLiteError(err error) error {
	if err != nil && strings.Contains(err.Error(), "(6410)") {
		return fmt.Errorf("%w: %w", err, errNoTempDir)
	}

	return err
}
