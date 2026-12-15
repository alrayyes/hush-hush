package api

import (
	"errors"
	"net/http"

	"github.com/alrayyes/hush-hush/internal/store"
)

// Preferences is the body of GET and PUT /preferences. Matches
// components.schemas.Preferences in api/openapi.yaml.
type Preferences struct {
	Theme *string `json:"theme"`
}

// handleGetPreferences reports the signed-in owner's saved preferences.
func handleGetPreferences(s objectStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		theme, err := s.CurrentUserTheme(r.Context())
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		out := Preferences{}
		if theme != "" {
			out.Theme = &theme
		}

		writeJSON(w, http.StatusOK, out)
	}
}

// handlePutPreferences saves the colour theme and echoes the preferences.
func handlePutPreferences(s objectStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req Preferences
		if !decodeRequest(w, r, &req) {
			return
		}

		theme := ""
		if req.Theme != nil {
			theme = *req.Theme
		}

		if err := s.SetCurrentUserTheme(r.Context(), theme); err != nil {
			if errors.Is(err, store.ErrInvalidTheme) {
				writeError(w, r, http.StatusUnprocessableEntity, err.Error())

				return
			}

			writeInternalError(w, r, err)

			return
		}

		writeJSON(w, http.StatusOK, Preferences{Theme: &theme})
	}
}
