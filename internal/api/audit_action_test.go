package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	hushhush "github.com/alrayyes/hush-hush/internal/api"
	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/require"
)

// queryAuditActions seeds one entry per action in order, asks GET /audit-log
// with the query, and returns the actions it hands back.
func queryAuditActionsWithTotal(t *testing.T, query string) (int, []string, string) {
	t.Helper()

	mux, s := newTestMux(t)

	for _, action := range []store.AuditAction{
		store.AuditActionCreate, store.AuditActionRead, store.AuditActionUpdate,
		store.AuditActionRead, store.AuditActionTokenRotate, store.AuditActionDelete,
	} {
		require.NoError(t, s.RecordAuditLog(context.Background(), "x", action, "", "10.0.0.1", "", ""))
	}

	req := httptest.NewRequest(http.MethodGet, "/audit-log"+query, nil)
	req.Header.Set("Authorization", "Bearer "+issueToken(t, s))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		return rec.Code, nil, ""
	}

	var entries []hushhush.AuditLogEntry
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &entries))

	actions := make([]string, 0, len(entries))
	for _, e := range entries {
		actions = append(actions, e.Action)
	}

	return rec.Code, actions, rec.Header().Get("X-Total-Count")
}

func queryAuditActions(t *testing.T, query string) (int, []string) {
	t.Helper()

	code, actions, _ := queryAuditActionsWithTotal(t, query)

	return code, actions
}

func TestAuditLogActionKeepsOnlyThatAction(t *testing.T) {
	t.Parallel()

	code, actions := queryAuditActions(t, "?action=read")
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, []string{"read", "read"}, actions)
}

func TestAuditLogActionRepeatedKeepsAnyOfThem(t *testing.T) {
	t.Parallel()

	_, actions := queryAuditActions(t, "?action=create&action=delete")
	require.Equal(t, []string{"create", "delete"}, actions)
}

func TestAuditLogNotActionDropsThatAction(t *testing.T) {
	t.Parallel()

	_, actions := queryAuditActions(t, "?not_action=read")
	require.Equal(t, []string{"create", "update", "token_rotate", "delete"}, actions)
}

func TestAuditLogNotActionRepeatedDropsAllOfThem(t *testing.T) {
	t.Parallel()

	_, actions := queryAuditActions(t, "?not_action=read&not_action=update")
	require.Equal(t, []string{"create", "token_rotate", "delete"}, actions)
}

func TestAuditLogActionAndNotActionTogetherNarrowTheResult(t *testing.T) {
	t.Parallel()

	_, actions := queryAuditActions(t, "?action=read&action=update&not_action=read")
	require.Equal(t, []string{"update"}, actions)
}

func TestAuditLogRefusesAnUnknownAction(t *testing.T) {
	t.Parallel()

	for _, query := range []string{"?action=peek", "?not_action=peek", "?action=read&not_action=peek"} {
		code, _ := queryAuditActions(t, query)
		require.Equal(t, http.StatusBadRequest, code, query)
	}
}

func TestAuditLogNamingOneActionInBothGivesNothing(t *testing.T) {
	t.Parallel()

	code, actions := queryAuditActions(t, "?action=read&not_action=read")
	require.Equal(t, http.StatusOK, code)
	require.Empty(t, actions)
}

func TestAuditLogTotalFollowsTheActionFilterNotThePage(t *testing.T) {
	t.Parallel()

	_, actions, total := queryAuditActionsWithTotal(t, "?not_action=read&limit=2")
	require.Equal(t, []string{"create", "update"}, actions)
	require.Equal(t, "4", total)
}

func TestAuditLogActionFilterHoldsAcrossAPageAndASort(t *testing.T) {
	t.Parallel()

	_, first, _ := queryAuditActionsWithTotal(t, "?not_action=read&order=desc&limit=2")
	require.Equal(t, []string{"delete", "token_rotate"}, first)

	_, after, _ := queryAuditActionsWithTotal(t, "?not_action=read&sort=action&order=asc&limit=2")
	require.Equal(t, []string{"create", "delete"}, after)

	_, byID, _ := queryAuditActionsWithTotal(t, "?not_action=read&after=3")
	require.Equal(t, []string{"token_rotate", "delete"}, byID)
}

func TestTheSpecAndTheStoreListTheSameAuditActions(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	var inSpec []string
	for _, v := range doc.Components.Schemas["AuditAction"].Value.Enum {
		inSpec = append(inSpec, v.(string))
	}

	var inStore []string
	for _, a := range store.AuditActions() {
		inStore = append(inStore, string(a))
	}

	require.Equal(t, inSpec, inStore)
}

func TestAuditLogRefusesMoreThanTwentyActionValues(t *testing.T) {
	t.Parallel()

	code, _ := queryAuditActions(t, "?"+strings.Repeat("action=read&", 21))
	require.Equal(t, http.StatusBadRequest, code)
}
