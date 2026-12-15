package store_test

import (
	"context"
	"testing"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/require"
)

func TestCurrentUserThemeIsEmptyUntilChosen(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)

	theme, err := s.CurrentUserTheme(context.Background())

	require.NoError(t, err)
	require.Empty(t, theme)
}

func TestSetCurrentUserThemeRoundTrips(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	ctx := context.Background()

	require.NoError(t, s.SetCurrentUserTheme(ctx, "dark"))

	theme, err := s.CurrentUserTheme(ctx)

	require.NoError(t, err)
	require.Equal(t, "dark", theme)
}

func TestSetCurrentUserThemeRejectsOtherValues(t *testing.T) {
	t.Parallel()

	for _, bad := range []string{"", "auto", "Dark", "dark "} {
		t.Run(bad, func(t *testing.T) {
			t.Parallel()

			s := openTestStore(t)

			err := s.SetCurrentUserTheme(context.Background(), bad)

			require.ErrorIs(t, err, store.ErrInvalidTheme)
		})
	}
}

func TestRejectedThemeLeavesTheStoredOneAlone(t *testing.T) {
	t.Parallel()

	s := openTestStore(t)
	ctx := context.Background()
	require.NoError(t, s.SetCurrentUserTheme(ctx, "light"))

	_ = s.SetCurrentUserTheme(ctx, "auto")

	theme, err := s.CurrentUserTheme(ctx)
	require.NoError(t, err)
	require.Equal(t, "light", theme)
}
