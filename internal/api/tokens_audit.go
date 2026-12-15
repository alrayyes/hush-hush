package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/alrayyes/hush-hush/internal/store"
)

// recordTokenAudit appends an audit row for a token action that has just
// succeeded: the action, the token's id as the object and the verified actor.
// It never takes the secret. On failure it answers 500 and returns false, the
// way the object handlers do. Call it only after the store call returned nil,
// so a refused action writes no row.
func recordTokenAudit(s objectStore, w http.ResponseWriter, r *http.Request, action store.AuditAction, id string) bool {
	actorType, actorID := actorFrom(r)
	if err := s.RecordAuditLog(r.Context(), id, action, callerFrom(r), sourceIPFrom(r), actorType, actorID); err != nil {
		writeInternalError(w, r, err)

		return false
	}

	return true
}

// revokeAndAudit revokes id and audits it. An id that's unknown is not an
// error for a revoke, and nothing was revoked, so it writes no row.
func revokeAndAudit(s objectStore, w http.ResponseWriter, r *http.Request, id string, revoke func(context.Context, string) error) bool {
	switch err := revoke(r.Context(), id); {
	case err == nil:
		return recordTokenAudit(s, w, r, store.AuditActionTokenRevoke, id)
	case errors.Is(err, store.ErrTokenNotFound):
		return true
	default:
		writeInternalError(w, r, err)

		return false
	}
}

// auditWho is who a request came from, as the audit log records it.
type auditWho struct {
	caller, ip, actorType, actorID string
}

func auditWhoFrom(r *http.Request) auditWho {
	actorType, actorID := actorFrom(r)

	return auditWho{caller: callerFrom(r), ip: sourceIPFrom(r), actorType: actorType, actorID: actorID}
}

// recordMCP is recordTokenAudit for an MCP tool, which answers with an error
// instead of a status.
func (a auditWho) recordMCP(ctx context.Context, s objectStore, action store.AuditAction, id, tool string) error {
	if err := s.RecordAuditLog(ctx, id, action, a.caller, a.ip, a.actorType, a.actorID); err != nil {
		return mcpInternalError(ctx, tool, err)
	}

	return nil
}
