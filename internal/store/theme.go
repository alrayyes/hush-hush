package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// ErrInvalidTheme is returned for a theme other than "light" or "dark".
var ErrInvalidTheme = errors.New("theme must be light or dark")

// CurrentUserTheme returns the sole user's saved colour theme, "light" or
// "dark", or empty if none was ever chosen (#1335).
func (s *Store) CurrentUserTheme(ctx context.Context) (string, error) {
	var theme sql.NullString

	if err := s.db.QueryRowContext(ctx, `SELECT theme FROM users LIMIT 1`).Scan(&theme); err != nil {
		return "", fmt.Errorf("select current user theme: %w", err)
	}

	return theme.String, nil
}

// SetCurrentUserTheme saves the sole user's colour theme.
func (s *Store) SetCurrentUserTheme(ctx context.Context, theme string) error {
	if theme != "light" && theme != "dark" {
		return ErrInvalidTheme
	}

	if _, err := s.execWrite(ctx, `UPDATE users SET theme = ?`, theme); err != nil {
		return fmt.Errorf("set current user theme: %w", err)
	}

	return nil
}
