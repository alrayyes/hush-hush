package api_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func putPreferences(t *testing.T, mux *http.ServeMux, sess, csrf *http.Cookie, body string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(http.MethodPut, "/preferences", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")

	if sess != nil {
		req.AddCookie(sess)
	}

	if csrf != nil {
		req.Header.Set("X-CSRF-Token", csrf.Value)
	}

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	return rec
}

func getPreferences(t *testing.T, mux *http.ServeMux, sess *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(http.MethodGet, "/preferences", nil)

	if sess != nil {
		req.AddCookie(sess)
	}

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	return rec
}

func signedIn(t *testing.T) (*http.ServeMux, *http.Cookie, *http.Cookie) {
	t.Helper()

	mux, _ := newTestMux(t)
	_, _, rec := registerCredential(t, mux, nil, "passkey")

	return mux, cookieFrom(t, rec, "session"), cookieFrom(t, rec, "csrf_token")
}

func TestPreferencesStartWithNoTheme(t *testing.T) {
	t.Parallel()

	mux, sess, _ := signedIn(t)

	rec := getPreferences(t, mux, sess)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"theme":null}`, rec.Body.String())
}

func TestPutPreferencesSavesTheTheme(t *testing.T) {
	t.Parallel()

	mux, sess, csrf := signedIn(t)

	put := putPreferences(t, mux, sess, csrf, `{"theme":"dark"}`)
	require.Equal(t, http.StatusOK, put.Code, put.Body.String())

	got := getPreferences(t, mux, sess)
	require.JSONEq(t, `{"theme":"dark"}`, got.Body.String())
}

func TestPutPreferencesRejectsAThemeThatIsNotLightOrDark(t *testing.T) {
	t.Parallel()

	for _, body := range []string{`{"theme":"auto"}`, `{"theme":""}`, `{"theme":null}`, `{}`} {
		t.Run(body, func(t *testing.T) {
			t.Parallel()

			mux, sess, csrf := signedIn(t)

			rec := putPreferences(t, mux, sess, csrf, body)

			require.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
		})
	}
}

func TestPutPreferencesNeedsASession(t *testing.T) {
	t.Parallel()

	mux, _, csrf := signedIn(t)

	rec := putPreferences(t, mux, nil, csrf, `{"theme":"dark"}`)

	require.Equal(t, http.StatusUnauthorized, rec.Code)
}

func TestGetPreferencesNeedsASession(t *testing.T) {
	t.Parallel()

	mux, _, _ := signedIn(t)

	require.Equal(t, http.StatusUnauthorized, getPreferences(t, mux, nil).Code)
}

func TestPutPreferencesNeedsTheCSRFToken(t *testing.T) {
	t.Parallel()

	mux, sess, _ := signedIn(t)

	rec := putPreferences(t, mux, sess, nil, `{"theme":"dark"}`)

	require.Equal(t, http.StatusUnauthorized, rec.Code)
}
