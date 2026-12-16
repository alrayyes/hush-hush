package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// AuditAction is one of the actions the audit log records: four about
// objects and five about tokens. Matches components.schemas.AuditLogEntry's
// action enum in api/openapi.yaml.
type AuditAction string

// The actions the audit log records - matches
// components.schemas.AuditLogEntry's action enum in api/openapi.yaml. A
// token action's object id is the token's id, never its secret.
const (
	AuditActionCreate AuditAction = "create"
	AuditActionRead   AuditAction = "read"
	AuditActionUpdate AuditAction = "update"
	AuditActionDelete AuditAction = "delete"

	AuditActionTokenCreate AuditAction = "token_create"
	AuditActionTokenRotate AuditAction = "token_rotate"
	AuditActionTokenExtend AuditAction = "token_extend"
	AuditActionTokenRevoke AuditAction = "token_revoke"
	AuditActionTokenPurge  AuditAction = "token_purge"
	// AuditActionRecoveryUsed is a sign-in through the recovery phrase.
	AuditActionRecoveryUsed AuditAction = "recovery_used"
	// AuditActionRecoveryPhraseReplaced is the owner swapping the recovery
	// phrase for a new one while signed in. Like AuditActionRecoveryUsed, its
	// object_id is the owner's user id, since the log is per object.
	AuditActionRecoveryPhraseReplaced AuditAction = "recovery_phrase_replaced"
)

// AuditActions is every action the audit log records, in the order the spec
// lists them.
func AuditActions() []AuditAction {
	return []AuditAction{
		AuditActionCreate, AuditActionRead, AuditActionUpdate, AuditActionDelete,
		AuditActionTokenCreate, AuditActionTokenRotate, AuditActionTokenExtend,
		AuditActionTokenRevoke, AuditActionTokenPurge,
		AuditActionRecoveryUsed, AuditActionRecoveryPhraseReplaced,
	}
}

// AuditOption sets an optional field on an audit entry.
type AuditOption func(*auditOptions)

type auditOptions struct {
	variantID string
}

// AuditVariant records which variant of the name the entry is about, by the
// object's UUID id. Leave it off for an entry that isn't about one object.
func AuditVariant(id string) AuditOption {
	return func(o *auditOptions) { o.variantID = id }
}

// RecordAuditLog appends an entry to the audit log. caller may be empty,
// recorded as NULL rather than an empty string, matching the spec's "the
// caller's presented identity, if any." ip is the request's source
// address - unlike caller, always present for a real request. actorType
// and actorID are the verified credential that authenticated the call
// ("token"/a token id, "session"/the admin account, or both empty for an
// unauthenticated read) - kept separate from caller, which stays
// self-reported and unverified (openspec/changes/web-ui/design.md's
// "Audit log actor" decision).
//
// There is deliberately no update or delete method alongside this one -
// the audit-log spec requires entries be immutable once recorded, and the
// simplest way to guarantee that is to never write the code that would
// violate it.
func (s *Store) RecordAuditLog(ctx context.Context, objectID string, action AuditAction, caller, ip, actorType, actorID string, opts ...AuditOption) error {
	var o auditOptions
	for _, opt := range opts {
		opt(&o)
	}

	callerValue := nullableString(caller)
	actorTypeValue := nullableString(actorType)
	actorIDValue := nullableString(actorID)

	now := time.Now().UTC().Format(time.RFC3339)

	if _, err := s.execWrite(ctx,
		`INSERT INTO audit_log (object_id, action, caller, ip, timestamp, actor_type, actor_id, variant_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		objectID, string(action), callerValue, ip, now, actorTypeValue, actorIDValue, nullableString(o.variantID),
	); err != nil {
		return fmt.Errorf("record audit log: %w", err)
	}

	return nil
}

func nullableString(v string) sql.NullString {
	if v == "" {
		return sql.NullString{}
	}

	return sql.NullString{String: v, Valid: true}
}

// AuditLogEntry is one recorded audit log entry. Matches
// components.schemas.AuditLogEntry in api/openapi.yaml.
type AuditLogEntry struct {
	ID        int64
	ObjectID  string
	Action    AuditAction
	Timestamp string
	Caller    string
	IP        string
	ActorType string
	ActorID   string
	// VariantID is the UUID of the object the entry is about, empty for an
	// entry written before it was recorded.
	VariantID string
}

// actorFilterNone is AuditLogFilter.Actor's sentinel value matching an
// unauthenticated read (actor_type IS NULL) - no real actor_id ever
// takes this value, since a session's is always "admin" and a token's
// is a generated id, so this doesn't collide with filtering by an actual
// actor (openspec/changes/web-ui-shadcn/design.md's "Audit log filter
// options" decision).
const actorFilterNone = "none"

// AuditSort names a column the audit log can be ordered by instead of by
// entry id - matches the sort enum of queryAuditLog in api/openapi.yaml.
type AuditSort string

// The columns the audit log can be ordered by.
const (
	AuditSortObjectID AuditSort = "object_id"
	AuditSortAction   AuditSort = "action"
	AuditSortActor    AuditSort = "actor"
)

// auditActorSortExpr is the label an entry's actor is shown as, as
// queryDistinctActors and the web UI build it. It is also what
// idx_audit_log_actor_label indexes: SQLite only uses an expression index for
// a query that spells the expression the same way.
const auditActorSortExpr = `CASE actor_type` +
	` WHEN 'session' THEN 'admin'` +
	` WHEN 'token' THEN 'token:' || coalesce(actor_id, '')` +
	` WHEN 'consumer_token' THEN 'consumer-token:' || coalesce(actor_id, '')` +
	` ELSE 'none' END`

// expr is the SQL the column sorts by. Only these fixed strings ever reach a
// query.
func (s AuditSort) expr() (string, bool) {
	switch s {
	case AuditSortObjectID:
		return "object_id", true
	case AuditSortAction:
		return "action", true
	case AuditSortActor:
		return auditActorSortExpr, true
	default:
		return "", false
	}
}

// ErrUnknownAuditCursor is returned for a sorted query whose cursor names no
// entry, since there is then no place in the order to continue from.
var ErrUnknownAuditCursor = errors.New("cursor names no audit log entry")

// errUnknownAuditSort guards the store against a column it has no order for.
var errUnknownAuditSort = errors.New("unknown audit log sort")

// AuditLogFilter narrows a QueryAuditLog call. A zero-value field means
// that filter is unset; every set field combines with AND, per
// api/openapi.yaml's queryAuditLog description. After and Limit are the
// cursor-pagination pair (design.md's "Audit log UI" decision) - After
// is the previous page's last entry's own ID, and a zero Limit means no
// limit at all rather than some implicit default, since a direct store
// caller (a test, a future CLI command) may genuinely want everything.
type AuditLogFilter struct {
	ObjectID string
	Caller   string
	// Actor matches actor_id exactly, except for the sentinel "none"
	// (actorFilterNone), which matches an unauthenticated read
	// (actor_type IS NULL) instead.
	Actor string
	// Actions keeps only entries with one of these actions, and NotActions
	// drops entries with any of them. Both empty means no restriction.
	Actions    []AuditAction
	NotActions []AuditAction
	From       time.Time
	To         time.Time
	After      int64
	// Before is After's counterpart for Desc: the previous page's last
	// (lowest) entry ID, so the next page continues with older entries.
	// Zero means unset; both may be set to bound an ID window.
	Before int64
	Limit  int
	// Sort orders by a column instead of by entry id, ties following id.
	Sort AuditSort
	// Cursor is the ID of the last entry of the previous page: only entries
	// after it in the order Sort and Desc give are returned. Zero means
	// unset.
	Cursor int64
	// Desc reverses the order: newest first with no Sort, so Limit keeps
	// the newest rows rather than the oldest.
	Desc bool
}

// QueryAuditLog returns matching entries in the order filter.Sort and
// filter.Desc give, which is oldest first when neither is set.
func (s *Store) QueryAuditLog(ctx context.Context, filter AuditLogFilter) ([]AuditLogEntry, error) {
	var cursorValue *string

	if filter.Sort != "" {
		expr, ok := filter.Sort.expr()
		if !ok {
			return nil, fmt.Errorf("query audit log: %w: %q", errUnknownAuditSort, filter.Sort)
		}

		if filter.Cursor != 0 {
			value, err := s.auditSortValue(ctx, expr, filter.Cursor)
			if err != nil {
				return nil, fmt.Errorf("query audit log: %w", err)
			}

			cursorValue = &value
		}
	}

	query, args := buildAuditLogQuery(filter, cursorValue)

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("query audit log: %w", err)
	}
	defer func() { _ = rows.Close() }()

	return scanAuditLogRows(rows)
}

// CountAuditLog returns how many entries match filter's own fields. Where a
// page starts and how long it is (Cursor, After, Before, Limit) don't count.
func (s *Store) CountAuditLog(ctx context.Context, filter AuditLogFilter) (int, error) {
	filter.After, filter.Before = 0, 0
	clauses, args := auditLogClauses(filter)

	query := `SELECT COUNT(*) FROM audit_log`
	if len(clauses) > 0 {
		// Fixed strings from this file alone, as in buildAuditLogQuery.
		query += " WHERE " + strings.Join(clauses, " AND ")
	}

	var total int
	if err := s.db.QueryRowContext(ctx, query, args...).Scan(&total); err != nil {
		return 0, fmt.Errorf("count audit log: %w", err)
	}

	return total, nil
}

// auditSortValue reads what the entry with this id sorts as under expr.
func (s *Store) auditSortValue(ctx context.Context, expr string, id int64) (string, error) {
	var value string

	// expr is one of AuditSort.expr's fixed strings.
	err := s.db.QueryRowContext(ctx, `SELECT `+expr+` FROM audit_log WHERE id = ?`, id).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrUnknownAuditCursor
	}

	if err != nil {
		return "", fmt.Errorf("read cursor entry: %w", err)
	}

	return value, nil
}

// buildAuditLogQuery assembles QueryAuditLog's SQL and its parameterized
// arguments - split out of QueryAuditLog itself only to stay under
// golangci-lint's funlen limit.
// cursorValue is what the entry filter.Cursor names sorts as, nil when
// filter.Sort or filter.Cursor is unset.
func buildAuditLogQuery(filter AuditLogFilter, cursorValue *string) (string, []any) {
	clauses, args := auditLogClauses(filter)
	orderBy, cursorClause, cursorArgs := auditLogOrder(filter, cursorValue)

	if cursorClause != "" {
		clauses = append(clauses, cursorClause)
		args = append(args, cursorArgs...)
	}

	query := `SELECT id, object_id, action, caller, ip, timestamp, actor_type, actor_id, variant_id FROM audit_log`
	if len(clauses) > 0 {
		// clauses are fixed strings from this file alone ("object_id
		// = ?" and the like) - every actual value travels through args
		// and a placeholder, never through this concatenation.
		query += " WHERE " + strings.Join(clauses, " AND ")
	}

	query += " ORDER BY " + orderBy

	if filter.Limit > 0 {
		query += " LIMIT ?"
		args = append(args, filter.Limit)
	}

	return query, args
}

// auditLogOrder returns the ORDER BY terms and, for a cursor, the condition
// that keeps only what follows it in that order.
func auditLogOrder(filter AuditLogFilter, cursorValue *string) (orderBy, clause string, args []any) {
	direction, beyond := "", ">"
	if filter.Desc {
		direction, beyond = " DESC", "<"
	}

	expr, sorted := filter.Sort.expr()
	if !sorted {
		if filter.Cursor != 0 {
			clause, args = "id "+beyond+" ?", []any{filter.Cursor}
		}

		return "id" + direction, clause, args
	}

	if cursorValue != nil {
		// The first condition is implied by the second. It is there so the
		// index is searched from the cursor rather than read from its start.
		clause = expr + " " + beyond + "= ? AND (" + expr + ", id) " + beyond + " (?, ?)"
		args = []any{*cursorValue, *cursorValue, filter.Cursor}
	}

	return expr + direction + ", id" + direction, clause, args
}

// appendActionClause adds "<prefix> (?, ?, ...)" for the actions, if any.
func appendActionClause(clauses []string, args []any, prefix string, actions []AuditAction) ([]string, []any) {
	if len(actions) == 0 {
		return clauses, args
	}

	marks := make([]string, len(actions))
	for i, action := range actions {
		marks[i] = "?"
		args = append(args, string(action))
	}

	return append(clauses, prefix+" ("+strings.Join(marks, ", ")+")"), args
}

// auditLogClauses is the conditions the filter's own fields add.
func auditLogClauses(filter AuditLogFilter) ([]string, []any) {
	var (
		clauses []string
		args    []any
	)

	if filter.ObjectID != "" {
		clauses = append(clauses, "object_id = ?")
		args = append(args, filter.ObjectID)
	}

	if filter.Caller != "" {
		clauses = append(clauses, "caller = ?")
		args = append(args, filter.Caller)
	}

	switch filter.Actor {
	case "":
	case actorFilterNone:
		clauses = append(clauses, "actor_type IS NULL")
	default:
		clauses = append(clauses, "actor_id = ?")
		args = append(args, filter.Actor)
	}

	clauses, args = appendActionClause(clauses, args, "action IN", filter.Actions)
	clauses, args = appendActionClause(clauses, args, "action NOT IN", filter.NotActions)

	if !filter.From.IsZero() {
		clauses = append(clauses, "timestamp >= ?")
		args = append(args, filter.From.UTC().Format(time.RFC3339))
	}

	if !filter.To.IsZero() {
		clauses = append(clauses, "timestamp <= ?")
		args = append(args, filter.To.UTC().Format(time.RFC3339))
	}

	if filter.After != 0 {
		clauses = append(clauses, "id > ?")
		args = append(args, filter.After)
	}

	if filter.Before != 0 {
		clauses = append(clauses, "id < ?")
		args = append(args, filter.Before)
	}

	return clauses, args
}

// scanAuditLogRows drains rows into entries - split out of QueryAuditLog
// itself only to stay under golangci-lint's funlen limit, not because the
// scanning loop is reused anywhere.
func scanAuditLogRows(rows *sql.Rows) ([]AuditLogEntry, error) {
	var entries []AuditLogEntry
	for rows.Next() {
		var (
			e                          AuditLogEntry
			action                     string
			caller, actorType, actorID sql.NullString
			variantID                  sql.NullString
		)

		if err := rows.Scan(&e.ID, &e.ObjectID, &action, &caller, &e.IP, &e.Timestamp, &actorType, &actorID, &variantID); err != nil {
			return nil, fmt.Errorf("scan audit log entry: %w", err)
		}

		e.Action = AuditAction(action)
		e.Caller = caller.String
		e.ActorType = actorType.String
		e.ActorID = actorID.String
		e.VariantID = variantID.String
		entries = append(entries, e)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate audit log: %w", err)
	}

	return entries, nil
}

// AuditActorOption is one selectable value for the actor filter select
// box: Value is what a later QueryAuditLog call's AuditLogFilter.Actor
// field expects back, and Label is what the audit log page's own
// auditActorLabel already renders that actor as.
type AuditActorOption struct {
	Value string
	Label string
}

// AuditLogFilterOptions is the distinct set of values GET /audit-log's
// own filter selects offer, computed from what actually appears in
// audit_log - not from GET /objects's currently-existing objects, since
// an audit entry outlives the object it's about by design (design.md's
// "Audit log filter options" decision).
type AuditLogFilterOptions struct {
	ObjectIDs []string
	Actors    []AuditActorOption
	Callers   []string
}

// QueryAuditLogFilterOptions returns every distinct object id, actor,
// and caller currently recorded in the audit log, sorted.
func (s *Store) QueryAuditLogFilterOptions(ctx context.Context) (AuditLogFilterOptions, error) {
	objectIDs, err := queryDistinctColumn(ctx, s.db, `SELECT DISTINCT object_id FROM audit_log ORDER BY object_id`)
	if err != nil {
		return AuditLogFilterOptions{}, fmt.Errorf("query distinct object ids: %w", err)
	}

	callers, err := queryDistinctColumn(ctx, s.db,
		`SELECT DISTINCT caller FROM audit_log WHERE caller IS NOT NULL ORDER BY caller`)
	if err != nil {
		return AuditLogFilterOptions{}, fmt.Errorf("query distinct callers: %w", err)
	}

	actors, err := queryDistinctActors(ctx, s.db)
	if err != nil {
		return AuditLogFilterOptions{}, fmt.Errorf("query distinct actors: %w", err)
	}

	return AuditLogFilterOptions{ObjectIDs: objectIDs, Actors: actors, Callers: callers}, nil
}

// queryDistinctColumn runs query (expected to select exactly one text
// column) and returns its rows as a plain slice.
func queryDistinctColumn(ctx context.Context, db *sql.DB, query string) ([]string, error) {
	rows, err := db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("select values: %w", explainSQLiteError(err))
	}
	defer func() { _ = rows.Close() }()

	var values []string
	for rows.Next() {
		var v string
		if err := rows.Scan(&v); err != nil {
			return nil, fmt.Errorf("scan value: %w", err)
		}

		values = append(values, v)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate values: %w", err)
	}

	return values, nil
}

// queryDistinctActors returns one AuditActorOption per distinct
// (actor_type, actor_id) pair recorded in the audit log, labeled the
// same way the frontend's own auditActorLabel renders them.
func queryDistinctActors(ctx context.Context, db *sql.DB) ([]AuditActorOption, error) {
	rows, err := db.QueryContext(ctx,
		`SELECT DISTINCT actor_type, actor_id FROM audit_log ORDER BY actor_type, actor_id`)
	if err != nil {
		return nil, fmt.Errorf("select actors: %w", explainSQLiteError(err))
	}
	defer func() { _ = rows.Close() }()

	var actors []AuditActorOption

	noneSeen := false

	for rows.Next() {
		var actorType, actorID sql.NullString
		if err := rows.Scan(&actorType, &actorID); err != nil {
			return nil, fmt.Errorf("scan actor: %w", err)
		}

		switch actorType.String {
		case "session":
			actors = append(actors, AuditActorOption{Value: actorID.String, Label: "admin"})
		case "token":
			actors = append(actors, AuditActorOption{Value: actorID.String, Label: "token:" + actorID.String})
		case "consumer_token":
			actors = append(actors, AuditActorOption{Value: actorID.String, Label: "consumer-token:" + actorID.String})
		default:
			// Entries with no verified actor all mean "none", however many
			// distinct rows they come from: the web UI keys options by value.
			if !noneSeen {
				actors = append(actors, AuditActorOption{Value: actorFilterNone, Label: actorFilterNone})
				noneSeen = true
			}
		}
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate actors: %w", err)
	}

	return actors, nil
}
