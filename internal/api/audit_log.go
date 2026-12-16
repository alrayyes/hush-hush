package api

import (
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"github.com/alrayyes/hush-hush/internal/store"
)

// Sentinels for GET /audit-log's own query-parameter validation.
var (
	errFromMustBeRFC3339   = errors.New("from must be RFC 3339")
	errToMustBeRFC3339     = errors.New("to must be RFC 3339")
	errAfterMustBeInteger  = errors.New("after must be a non-negative integer")
	errBeforeMustBeInteger = errors.New("before must be a positive integer")
	errInvalidOrder        = errors.New("order must be asc or desc")
	errUnknownAction       = errors.New("action and not_action must each be an audit action")
	errInvalidLimit        = errors.New("limit must be an integer between 1 and 500")
	errInvalidSort         = errors.New("sort must be object_id, action or actor")
	errCursorMustBeInteger = errors.New("cursor must be a positive integer")
)

// AuditLogEntry is one entry in a queryAuditLog response. Matches
// components.schemas.AuditLogEntry in api/openapi.yaml.
type AuditLogEntry struct {
	ID        int64  `json:"id"`
	ObjectID  string `json:"object_id"`
	Action    string `json:"action"`
	Timestamp string `json:"timestamp"`
	Caller    string `json:"caller,omitempty"`
	IP        string `json:"ip"`
	ActorType string `json:"actor_type,omitempty"`
	ActorID   string `json:"actor_id,omitempty"`
	// VariantID is the UUID of the object the entry is about, left out for an
	// entry written before it was recorded.
	VariantID string `json:"variant_id,omitempty"`
}

// defaultAuditLogLimit and maxAuditLogLimit match api/openapi.yaml's
// `limit` parameter - design.md's "Audit log UI" decision.
const (
	defaultAuditLogLimit = 50
	maxAuditLogLimit     = 500
)

// handleQueryAuditLog returns one page of audit log entries matching the
// given filters, oldest first unless sort or order say otherwise. It names who
// fetched what, so it takes a session or a write token (ADR 40).
func handleQueryAuditLog(s objectStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		filter, err := auditLogFilterFrom(r.URL.Query())
		if err != nil {
			writeError(w, r, http.StatusBadRequest, err.Error())

			return
		}

		rows, err := s.QueryAuditLog(r.Context(), filter)
		if errors.Is(err, store.ErrUnknownAuditCursor) {
			writeError(w, r, http.StatusBadRequest, store.ErrUnknownAuditCursor.Error())

			return
		}

		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		total, err := s.CountAuditLog(r.Context(), filter)
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		w.Header().Set("X-Total-Count", strconv.Itoa(total))
		writeJSON(w, http.StatusOK, auditLogEntriesFrom(rows))
	}
}

// auditLogFilterFrom parses GET /audit-log's query parameters into a
// store.AuditLogFilter, applying limit's documented default and cap.
func auditLogFilterFrom(q url.Values) (store.AuditLogFilter, error) {
	filter := store.AuditLogFilter{
		ObjectID: q.Get("object_id"),
		Caller:   q.Get("caller"),
		Actor:    q.Get("actor"),
		Limit:    defaultAuditLogLimit,
	}

	if from := q.Get("from"); from != "" {
		t, err := time.Parse(time.RFC3339, from)
		if err != nil {
			return store.AuditLogFilter{}, errFromMustBeRFC3339
		}

		filter.From = t
	}

	if to := q.Get("to"); to != "" {
		t, err := time.Parse(time.RFC3339, to)
		if err != nil {
			return store.AuditLogFilter{}, errToMustBeRFC3339
		}

		filter.To = t
	}

	var err error

	if filter.Actions, err = auditActionsFrom(q["action"]); err != nil {
		return store.AuditLogFilter{}, err
	}

	if filter.NotActions, err = auditActionsFrom(q["not_action"]); err != nil {
		return store.AuditLogFilter{}, err
	}

	if err := parseAuditLogPosition(q, &filter); err != nil {
		return store.AuditLogFilter{}, err
	}

	if limit := q.Get("limit"); limit != "" {
		n, err := strconv.Atoi(limit)
		if err != nil || n < 1 || n > maxAuditLogLimit {
			return store.AuditLogFilter{}, errInvalidLimit
		}

		filter.Limit = n
	}

	return filter, nil
}

// maxAuditActionValues is the spec's maxItems for action and not_action.
const maxAuditActionValues = 20

// auditActionsFrom turns repeated action parameters into audit actions,
// refusing a value the log never records.
func auditActionsFrom(values []string) ([]store.AuditAction, error) {
	if len(values) > maxAuditActionValues {
		return nil, errUnknownAction
	}

	actions := make([]store.AuditAction, 0, len(values))

	for _, v := range values {
		if !slices.Contains(store.AuditActions(), store.AuditAction(v)) {
			return nil, errUnknownAction
		}

		actions = append(actions, store.AuditAction(v))
	}

	return actions, nil
}

// parseAuditLogPosition sets the filter's order and the place in it to read
// from: sort, order, cursor, after and before.
func parseAuditLogPosition(q url.Values, filter *store.AuditLogFilter) error {
	var err error

	if filter.After, err = parseAuditLogCursor(q.Get("after"), 0, errAfterMustBeInteger); err != nil {
		return err
	}

	if filter.Before, err = parseAuditLogCursor(q.Get("before"), 1, errBeforeMustBeInteger); err != nil {
		return err
	}

	if filter.Cursor, err = parseAuditLogCursor(q.Get("cursor"), 1, errCursorMustBeInteger); err != nil {
		return err
	}

	switch sort := store.AuditSort(q.Get("sort")); sort {
	case "", store.AuditSortObjectID, store.AuditSortAction, store.AuditSortActor:
		filter.Sort = sort
	default:
		return errInvalidSort
	}

	switch q.Get("order") {
	case "", "asc":
	case "desc":
		filter.Desc = true
	default:
		return errInvalidOrder
	}

	return nil
}

// parseAuditLogCursor parses an `after`, `before` or `cursor` value: empty
// means unset (zero), otherwise an integer of at least min, or errInvalid.
func parseAuditLogCursor(raw string, minimum int64, errInvalid error) (int64, error) {
	if raw == "" {
		return 0, nil
	}

	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id < minimum {
		return 0, errInvalid
	}

	return id, nil
}

// AuditActorOption is one selectable actor value in a
// queryAuditLogFilterOptions response. Matches
// components.schemas.AuditActorOption in api/openapi.yaml.
type AuditActorOption struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

// AuditLogFilterOptions is the queryAuditLogFilterOptions response shape.
// Matches components.schemas.AuditLogFilterOptions in api/openapi.yaml.
type AuditLogFilterOptions struct {
	ObjectIDs []string           `json:"object_ids"`
	Actors    []AuditActorOption `json:"actors"`
	Callers   []string           `json:"callers"`
}

// handleQueryAuditLogFilterOptions returns every distinct object id,
// actor, and caller currently recorded in the audit log - what backs the
// web UI's own filter select boxes with real values instead of a
// free-text guess. Takes the same credential as GET /audit-log itself.
func handleQueryAuditLogFilterOptions(s objectStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		options, err := s.QueryAuditLogFilterOptions(r.Context())
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		writeJSON(w, http.StatusOK, auditLogFilterOptionsFrom(options))
	}
}

func auditLogFilterOptionsFrom(options store.AuditLogFilterOptions) AuditLogFilterOptions {
	objectIDs := options.ObjectIDs
	if objectIDs == nil {
		objectIDs = []string{}
	}

	callers := options.Callers
	if callers == nil {
		callers = []string{}
	}

	actors := make([]AuditActorOption, len(options.Actors))
	for i, a := range options.Actors {
		actors[i] = AuditActorOption{Value: a.Value, Label: a.Label}
	}

	return AuditLogFilterOptions{ObjectIDs: objectIDs, Actors: actors, Callers: callers}
}

func auditLogEntriesFrom(rows []store.AuditLogEntry) []AuditLogEntry {
	entries := make([]AuditLogEntry, len(rows))
	for i, row := range rows {
		entries[i] = AuditLogEntry{
			ID:        row.ID,
			ObjectID:  row.ObjectID,
			Action:    string(row.Action),
			Timestamp: row.Timestamp,
			Caller:    row.Caller,
			IP:        row.IP,
			ActorType: row.ActorType,
			ActorID:   row.ActorID,
			VariantID: row.VariantID,
		}
	}

	return entries
}
