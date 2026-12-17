package api

import (
	"context"
	"errors"
	"fmt"
	"net/url"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// addMCPAuditLogTool registers the tool over the audit log, which GET
// /audit-log serves over HTTP.
func addMCPAuditLogTool(srv *mcp.Server, s objectStore) {
	mcp.AddTool(srv, &mcp.Tool{
		Name:        "audit_log",
		Description: "Query the audit log: every create, read, update and delete of a secret, with when, who and from where. Filters combine with AND. One page of 50, oldest first, unless sort, order or limit say otherwise; pass cursor with the last id you got to read the next page of the same query.",
	}, mcpAuditLog(s))

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "audit_log_filter_options",
		Description: "List every object id, actor and caller the audit log holds, so audit_log can be filtered by a value that exists. Takes no arguments.",
	}, mcpAuditLogFilterOptions(s))
}

// mcpAuditLogInput is the "audit_log" tool's input, mirroring GET /audit-log's
// query parameters. The cursors and limit are pointers so one that is left
// out is told apart from a 0, which is refused.
type mcpAuditLogInput struct {
	ObjectID  string   `json:"object_id,omitempty" maxLength:"128" jsonschema:"only entries for this object's slug or id"`
	Caller    string   `json:"caller,omitempty" maxLength:"128" jsonschema:"only entries recorded with this self-reported caller"`
	Actor     string   `json:"actor,omitempty" maxLength:"128" jsonschema:"only entries by this verified actor (a token id), or none for unauthenticated reads"`
	Action    []string `json:"action,omitempty" jsonschema:"only entries with one of these actions (create, read, update, delete, token_create, token_rotate, token_extend, token_revoke, token_purge, recovery_used, recovery_phrase_replaced)"`
	NotAction []string `json:"not_action,omitempty" jsonschema:"leave out entries with any of these actions; [\"read\"] is everything except reads, and covers actions added later"`
	From      string   `json:"from,omitempty" maxLength:"64" jsonschema:"only entries at or after this RFC 3339 time"`
	To        string   `json:"to,omitempty" maxLength:"64" jsonschema:"only entries at or before this RFC 3339 time"`
	After     *int     `json:"after,omitempty" jsonschema:"only entries with an id above this, for paging forward"`
	Before    *int     `json:"before,omitempty" jsonschema:"only entries with an id below this, for paging back"`
	Sort      string   `json:"sort,omitempty" jsonschema:"order the whole log by object_id, action or actor instead of by id"`
	Order     string   `json:"order,omitempty" jsonschema:"asc (lowest or oldest first, the default) or desc"`
	Cursor    *int     `json:"cursor,omitempty" jsonschema:"the last id of the page you have, to read what follows it in the same order"`
	Limit     *int     `json:"limit,omitempty" jsonschema:"how many entries to return, 1 to 500; 50 when left out"`
}

// query is the input as the query string GET /audit-log reads, so the tool
// and the route parse and bound the filter in one place.
func (in mcpAuditLogInput) query() url.Values {
	q := url.Values{}

	for name, value := range map[string]string{
		"object_id": in.ObjectID, "caller": in.Caller, "actor": in.Actor,
		"from": in.From, "to": in.To, "sort": in.Sort, "order": in.Order,
		"after": optionalInt(in.After), "before": optionalInt(in.Before),
		"cursor": optionalInt(in.Cursor), "limit": optionalInt(in.Limit),
	} {
		if value != "" {
			q.Set(name, value)
		}
	}

	if len(in.Action) > 0 {
		q["action"] = in.Action
	}

	if len(in.NotAction) > 0 {
		q["not_action"] = in.NotAction
	}

	return q
}

// mcpAuditLog is the "audit_log" tool's handler - the same query
// handleQueryAuditLog (audit_log.go) performs over HTTP. Reading the log
// writes no entry, matching the route.
func mcpAuditLog(s objectStore) mcp.ToolHandlerFor[mcpAuditLogInput, []AuditLogEntry] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in mcpAuditLogInput) (*mcp.CallToolResult, []AuditLogEntry, error) {
		if err := checkLimits(in); err != nil {
			return nil, nil, err
		}

		filter, err := auditLogFilterFrom(in.query())
		if err != nil {
			return nil, nil, err
		}

		rows, err := s.QueryAuditLog(ctx, filter)
		if errors.Is(err, store.ErrUnknownAuditCursor) {
			return nil, nil, store.ErrUnknownAuditCursor
		}

		if err != nil {
			return nil, nil, mcpInternalError(ctx, "audit_log", err)
		}

		total, err := s.CountAuditLog(ctx, filter)
		if err != nil {
			return nil, nil, mcpInternalError(ctx, "audit_log", err)
		}

		entries := auditLogEntriesFrom(rows)

		return auditSummary(len(entries), total), entries, nil
	}
}

// mcpAuditLogFilterOptionsInput is empty: GET /audit-log/filter-options takes
// no parameters.
type mcpAuditLogFilterOptionsInput struct{}

// mcpAuditLogFilterOptions is the "audit_log_filter_options" tool's handler -
// the same lookup handleQueryAuditLogFilterOptions (audit_log.go) performs
// over HTTP, shaped by the same function.
func mcpAuditLogFilterOptions(s objectStore) mcp.ToolHandlerFor[mcpAuditLogFilterOptionsInput, AuditLogFilterOptions] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, _ mcpAuditLogFilterOptionsInput) (*mcp.CallToolResult, AuditLogFilterOptions, error) {
		options, err := s.QueryAuditLogFilterOptions(ctx)
		if err != nil {
			return nil, AuditLogFilterOptions{}, mcpInternalError(ctx, "audit_log_filter_options", err)
		}

		return nil, auditLogFilterOptionsFrom(options), nil
	}
}

// auditSummary is HTTP's X-Total-Count as a result's text. The log is paged by
// cursor, so there is no offset to name, unlike pageSummary.
func auditSummary(returned, total int) *mcp.CallToolResult {
	return &mcp.CallToolResult{Content: []mcp.Content{
		&mcp.TextContent{Text: fmt.Sprintf("%d returned, %d match in all.", returned, total)},
	}}
}
