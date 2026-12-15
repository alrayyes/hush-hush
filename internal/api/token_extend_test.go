package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/stretchr/testify/require"
)

const day = 24 * time.Hour

func extend(t *testing.T, mux http.Handler, s *store.Store, path string, ttl time.Duration) *httptest.ResponseRecorder {
	t.Helper()

	cookie := seedSession(t, s)
	sess, err := s.GetSession(t.Context(), cookie.Value)
	require.NoError(t, err)

	body := `{"ttl_seconds":` + strconv.FormatInt(int64(ttl/time.Second), 10) + `}`

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, tokenRequest(t, http.MethodPost, path, []byte(body), cookie, sess.CSRFToken, true))

	return rec
}

func issuedDaysAgo(t *testing.T, s *store.Store, table, id string, days int) {
	t.Helper()

	_, err := s.DB().ExecContext(t.Context(), `UPDATE `+table+` SET secret_issued_at = ? WHERE id = ?`,
		time.Now().UTC().Add(-time.Duration(days)*day).Format(time.RFC3339), id)
	require.NoError(t, err)
}

func TestExtendTokenMovesTheExpiryAndKeepsTheSecret(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	wt, secret, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)

	rec := extend(t, mux, s, "/tokens/"+wt.ID+"/extend", 60*day)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var got hushhush.TokenMetadata
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	expiry, err := time.Parse(time.RFC3339, got.ExpiresAt)
	require.NoError(t, err)
	require.WithinDuration(t, time.Now().Add(60*day), expiry, time.Minute)

	valid, err := s.ValidateWriteToken(t.Context(), secret)
	require.NoError(t, err)
	require.True(t, valid)
}

func TestExtendTokenPastTheLimitIsAnUnprocessableEntityNamingTheDate(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)
	issuedDaysAgo(t, s, "write_tokens", wt.ID, 300)

	rec := extend(t, mux, s, "/tokens/"+wt.ID+"/extend", 200*day)

	require.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
	limit := time.Now().UTC().Add(65 * day).Format("2006-01-02")
	require.Contains(t, rec.Body.String(), limit)
}

func TestExtendTokenUnknownIDIsNotFound(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)

	require.Equal(t, http.StatusNotFound, extend(t, mux, s, "/tokens/0000000000000000/extend", day).Code)
}

func TestExtendTokenRevokedIsConflict(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)
	require.NoError(t, s.RevokeWriteToken(t.Context(), wt.ID))

	require.Equal(t, http.StatusConflict, extend(t, mux, s, "/tokens/"+wt.ID+"/extend", 60*day).Code)
}

func TestExtendTokenWithZeroTTLIsBadRequest(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)

	require.Equal(t, http.StatusBadRequest, extend(t, mux, s, "/tokens/"+wt.ID+"/extend", 0).Code)
}

func TestExtendTokenWithoutTTLIsRejected(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)

	cookie := seedSession(t, s)
	sess, err := s.GetSession(t.Context(), cookie.Value)
	require.NoError(t, err)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, tokenRequest(t, http.MethodPost, "/tokens/"+wt.ID+"/extend", []byte(`{}`), cookie, sess.CSRFToken, true))

	require.Equal(t, http.StatusBadRequest, rec.Code)
}

func TestExtendTokenNeedsASession(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	wt, secret, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)

	req := httptest.NewRequest(http.MethodPost, "/tokens/"+wt.ID+"/extend", strings.NewReader(`{"ttl_seconds":86400}`))
	req.Header.Set("Authorization", "Bearer "+secret)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	require.Equal(t, http.StatusUnauthorized, rec.Code)
}

func TestExtendConsumerTokenMovesTheExpiry(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ct, _, err := s.CreateConsumerToken(t.Context(), "homelab", "read", 10*day)
	require.NoError(t, err)

	rec := extend(t, mux, s, "/consumer-tokens/"+ct.ID+"/extend", 60*day)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var got hushhush.ConsumerTokenMetadata
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	expiry, err := time.Parse(time.RFC3339, got.ExpiresAt)
	require.NoError(t, err)
	require.WithinDuration(t, time.Now().Add(60*day), expiry, time.Minute)
}

func TestExtendConsumerTokenPastTheLimitIsUnprocessable(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	ct, _, err := s.CreateConsumerToken(t.Context(), "homelab", "read", 10*day)
	require.NoError(t, err)
	issuedDaysAgo(t, s, "consumer_tokens", ct.ID, 300)

	require.Equal(t, http.StatusUnprocessableEntity, extend(t, mux, s, "/consumer-tokens/"+ct.ID+"/extend", 200*day).Code)
}

func listedToken(t *testing.T, mux http.Handler, s *store.Store, path string) map[string]any {
	t.Helper()

	cookie := seedSession(t, s)
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)

	var items []map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &items))
	require.Len(t, items, 1)

	return items[0]
}

func TestListedTokenOffersExtendWithAnExtendableUntilDate(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	_, _, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)

	got := listedToken(t, mux, s, "/tokens")

	require.Contains(t, got["allowed_actions"], "extend")
	until, err := time.Parse(time.RFC3339, got["extendable_until"].(string))
	require.NoError(t, err)
	require.WithinDuration(t, time.Now().Add(365*day), until, time.Minute)
}

func TestListedTokenAtItsLimitDoesNotOfferExtend(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)
	issuedDaysAgo(t, s, "write_tokens", wt.ID, 360)
	// issued 360 days ago, so the limit is 5 days out, and it expires then.
	_, err = s.DB().ExecContext(t.Context(), `UPDATE write_tokens SET expires_at = ? WHERE id = ?`,
		time.Now().UTC().Add(5*day).Format(time.RFC3339), wt.ID)
	require.NoError(t, err)

	got := listedToken(t, mux, s, "/tokens")

	require.NotContains(t, got["allowed_actions"], "extend")
}

func TestListedDeadTokenHasNoExtendableUntil(t *testing.T) {
	t.Parallel()

	mux, s := newTestMux(t)
	wt, _, err := s.CreateWriteToken(t.Context(), "ci", 10*day, "admin")
	require.NoError(t, err)
	require.NoError(t, s.RevokeWriteToken(t.Context(), wt.ID))

	got := listedToken(t, mux, s, "/tokens")

	require.NotContains(t, got, "extendable_until")
}
