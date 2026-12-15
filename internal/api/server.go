package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/go-webauthn/webauthn/webauthn"
)

// MuxOption sets an optional NewMux setting.
type MuxOption func(*muxOptions)

type muxOptions struct {
	instanceLabel string
	readiness     *Readiness
	now           func() time.Time
}

// WithInstanceLabel sets the operator's short label for this instance,
// reported as `environment` on GET /healthz. Empty means none.
func WithInstanceLabel(label string) MuxOption {
	return func(o *muxOptions) { o.instanceLabel = label }
}

// WithReadiness supplies the Readiness /readyz answers from, so the caller can
// Drain it when shutdown starts. Without it the mux makes its own around the
// store, which nothing can drain.
func WithReadiness(r *Readiness) MuxOption {
	return func(o *muxOptions) { o.readiness = r }
}

// objectStore is what this package needs from a store - defined here,
// the consuming package, per go.md's "define interfaces in the consuming
// package, not alongside the implementation". *store.Store satisfies it;
// a handler-level test can satisfy it with a fake instead of a real
// database (go-test.md's "reach for a fake before a mock").
type objectStore interface {
	CreateObject(ctx context.Context, slug string, value []byte, usedBy []string, description, ownerID string, opts ...store.ObjectOption) error
	GetObject(ctx context.Context, slug string, opts ...store.ObjectOption) (store.Object, error)
	ListObjects(ctx context.Context, filter store.ObjectFilter) ([]store.Object, error)
	ListConsumers(ctx context.Context) ([]string, error)
	ListConsumersPage(ctx context.Context, filter store.ConsumerFilter) (store.ConsumerPage, error)
	AddConsumer(ctx context.Context, name string) error
	UpdateConsumer(ctx context.Context, name, newName, publicKey string) (store.ConsumerEntry, error)
	DeleteConsumer(ctx context.Context, name string) error
	UpdateObject(ctx context.Context, slug string, value []byte, usedBy *[]string, opts ...store.ObjectOption) error
	PatchObject(ctx context.Context, slug string, patch store.ObjectPatch, opts ...store.ObjectOption) (id, newSlug string, err error)
	DeleteObject(ctx context.Context, slug string, opts ...store.ObjectOption) error
	Ready(ctx context.Context) error
	RecordAuditLog(ctx context.Context, objectID string, action store.AuditAction, caller, ip, actorType, actorID string, opts ...store.AuditOption) error
	QueryAuditLog(ctx context.Context, filter store.AuditLogFilter) ([]store.AuditLogEntry, error)
	CountAuditLog(ctx context.Context, filter store.AuditLogFilter) (int, error)
	QueryAuditLogFilterOptions(ctx context.Context) (store.AuditLogFilterOptions, error)
	AuthenticateWriteToken(ctx context.Context, token string) (id string, valid bool, err error)
	CreateWriteToken(ctx context.Context, description string, ttl time.Duration, owner string) (store.WriteToken, string, error)
	ListWriteTokens(ctx context.Context) ([]store.WriteToken, error)
	PurgeWriteToken(ctx context.Context, id string) error
	RevokeWriteToken(ctx context.Context, id string) error
	RotateWriteToken(ctx context.Context, id string, ttl time.Duration) (store.WriteToken, string, error)
	ExtendWriteToken(ctx context.Context, id string, ttl, maxLife time.Duration) (store.WriteToken, error)
	UpdateWriteTokenUsage(ctx context.Context, id, usedAt string) error

	AuthenticateConsumerToken(ctx context.Context, token string) (id, consumer string, valid bool, err error)
	CreateConsumerToken(ctx context.Context, consumer, description string, ttl time.Duration) (store.ConsumerToken, string, error)
	ListConsumerTokens(ctx context.Context) ([]store.ConsumerToken, error)
	PurgeConsumerToken(ctx context.Context, id string) error
	RevokeConsumerToken(ctx context.Context, id string) error
	RotateConsumerToken(ctx context.Context, id string, ttl time.Duration) (store.ConsumerToken, string, error)
	ExtendConsumerToken(ctx context.Context, id string, ttl, maxLife time.Duration) (store.ConsumerToken, error)
	UpdateConsumerTokenUsage(ctx context.Context, id, usedAt string) error

	Register(ctx context.Context, reg store.Registration) error
	ListCredentials(ctx context.Context) ([]store.Credential, error)
	UpdateCredentialUsage(ctx context.Context, id string, signCount uint32, lastUsedAt string) error
	RenameCredential(ctx context.Context, id, nickname string) error
	DeleteCredential(ctx context.Context, id string) error

	CurrentUserID(ctx context.Context) (string, error)
	CurrentUserPublicKey(ctx context.Context) (string, error)
	CurrentUserRecoveryCreatedAt(ctx context.Context) (string, error)
	ReplaceRecoveryPhrase(ctx context.Context, blob, verifier, createdAt string) error
	SetRecoveryIdentity(ctx context.Context, publicKey, blob, verifier, createdAt, credentialID, wrapped string) error
	CurrentUserRecovery(ctx context.Context) (verifier, wrapped string, err error)
	SaveRecoveryCeremony(ctx context.Context, c store.RecoveryCeremony) error
	RecoveryCeremony(ctx context.Context, id string) (store.RecoveryCeremony, error)
	CompleteRecovery(ctx context.Context, c store.RecoveryCompletion) error
	CurrentUserLastRecoveryAt(ctx context.Context) (string, error)
	CurrentUserTheme(ctx context.Context) (string, error)
	SetCurrentUserTheme(ctx context.Context, theme string) error

	CreateSession(ctx context.Context, sess store.Session) error
	GetSession(ctx context.Context, id string) (store.Session, error)
	DeleteSession(ctx context.Context, id string) error

	SaveCeremony(ctx context.Context, id, kind string, data []byte, createdAt, expiresAt string) error
	GetAndDeleteCeremony(ctx context.Context, id, kind string) ([]byte, error)
}

// NewMux wires the handlers registered against api/openapi.yaml. Every
// create, update, and delete call is checked against s's issued write
// tokens (alrayyes/hush-hush#72). Reading an object, listing and the audit
// log take a credential too (ADR 24, ADR 40).
//
// publicURL is the server's own PUBLIC_URL config, used only to derive
// the WebAuthn relying party's RPID/RPOrigins (design.md's "Relying party
// ID/origin" decision) - empty is a valid, expected value for a
// deployment that hasn't enabled the web UI yet, in which case every
// /auth/* ceremony endpoint answers with a configuration error rather
// than the server refusing to start.
//
// webBuild is the embedded SPA's build output, served as the fallback
// for any request that doesn't match a known API route (design.md's
// "Routing boundary" decision) - never intercepting /objects,
// /audit-log, /healthz, /mcp, or any /auth, /credentials, or /tokens
// path. /audit-log and /consumers are both paths an API route and a page
// route claim; handleHardNavRoute decides between them per request
// rather than the mux picking one at registration time
// (alrayyes/hush-hush#272, alrayyes/hush-hush#295).
//
// version is the running binary's own version, echoed by /healthz for
// the web UI's footer to link to the changelog page, and by /mcp's own
// Implementation.Version for an MCP client that asks.
func NewMux(s objectStore, publicURL string, webBuild fs.FS, version string, opts ...MuxOption) *http.ServeMux {
	var o muxOptions
	for _, opt := range opts {
		opt(&o)
	}

	wa, err := newWebAuthn(publicURL)
	if err != nil {
		wa = nil
	}

	staticHandler := handleStatic(webBuild)

	serveMux := http.NewServeMux()
	mux := limitedMux{serveMux}
	mux.HandleFunc("GET /healthz", handleHealth(version, o.instanceLabel))
	mux.HandleFunc("GET /readyz", handleReady(readinessFor(o, s)))
	mux.HandleFunc("POST /objects", requireWriteAccess(s, true, handleCreateObject(s)))
	mux.HandleFunc("GET /objects", requireWriteAccess(s, false, handleListObjects(s)))
	mux.HandleFunc("GET /consumers", handleHardNavRoute(requireWriteAccess(s, false, handleListConsumers(s)), staticHandler))
	mux.HandleFunc("POST /consumers", requireWriteAccess(s, true, handleAddConsumer(s)))
	// {name...} rather than {name}: a consumer name routinely contains
	// "/" (homelab/vps-docker) and has to match everything after
	// /consumers/ as one value, not stop at the first path segment
	// boundary (api/openapi.yaml's consumerName parameter). This is also
	// why a public key gets its own request field on this same endpoint
	// rather than a nested path like /consumers/{name}/public-key: a
	// trailing path segment after a name that can itself contain "/"
	// isn't reliably distinguishable from part of the name.
	mux.HandleFunc("PATCH /consumers/{name...}", requireWriteAccess(s, true, handleUpdateConsumer(s)))
	mux.HandleFunc("DELETE /consumers/{name...}", requireWriteAccess(s, true, handleDeleteConsumer(s)))
	mux.HandleFunc("GET /objects/{slug}", requireReadAccess(s, handleGetObject(s)))
	mux.HandleFunc("GET /objects/{slug}/used-by", requireReadAccess(s, handleGetObjectUsedBy(s)))
	mux.HandleFunc("PUT /objects/{slug}", requireWriteAccess(s, true, handleUpdateObject(s)))
	mux.HandleFunc("PATCH /objects/{slug}", requireWriteAccess(s, true, handlePatchObject(s)))
	mux.HandleFunc("DELETE /objects/{slug}", requireWriteAccess(s, true, handleDeleteObject(s)))

	mux.HandleFunc("GET /audit-log", handleHardNavRoute(requireWriteAccess(s, false, handleQueryAuditLog(s)), staticHandler))
	mux.HandleFunc("GET /audit-log/filter-options", requireWriteAccess(s, false, handleQueryAuditLogFilterOptions(s)))

	mux.HandleFunc("POST /mcp", requireWriteAccess(s, true, handleMCP(s, version)))

	mux.HandleFunc("POST /auth/register/begin", handleBeginRegistration(s, wa))
	mux.HandleFunc("POST /auth/register/finish", handleFinishRegistration(s, wa))
	mux.HandleFunc("POST /auth/login/begin", handleBeginLogin(s, wa))
	mux.HandleFunc("POST /auth/login/finish", handleFinishLogin(s, wa))
	registerOwnerAuthRoutes(mux, s, wa)
	registerRecoverRoutes(mux, s, wa, o.now)
	mux.HandleFunc("POST /auth/logout", requireSession(s, requireCSRF(handleLogout(s))))

	mux.HandleFunc("GET /preferences", requireSession(s, handleGetPreferences(s)))
	mux.HandleFunc("PUT /preferences", requireSession(s, requireCSRF(handlePutPreferences(s))))
	mux.HandleFunc("GET /credentials", requireSession(s, handleListCredentials(s)))
	mux.HandleFunc("PATCH /credentials/{id}", requireSession(s, requireCSRF(handleRenameCredential(s))))
	mux.HandleFunc("DELETE /credentials/{id}", requireSession(s, requireCSRF(handleDeleteCredential(s))))

	registerTokenRoutes(mux, s)

	mux.Handle("/", staticHandler)

	return serveMux
}

// registerTokenRoutes wires up both write bearer token and consumer read
// token management endpoints - split out of NewMux to keep it under
// golangci-lint's funlen limit, not because these routes are handled any
// differently from the rest of it.
func registerTokenRoutes(mux limitedMux, s objectStore) {
	mux.HandleFunc("POST /tokens", requireSession(s, requireCSRF(handleCreateToken(s))))
	mux.HandleFunc("GET /tokens", requireSession(s, handleListTokens(s)))
	mux.HandleFunc("DELETE /tokens/{id}", requireSession(s, requireCSRF(handleRevokeToken(s))))
	mux.HandleFunc("POST /tokens/{id}/rotate", requireSession(s, requireCSRF(handleRotateToken(s))))
	mux.HandleFunc("POST /tokens/{id}/extend", requireSession(s, requireCSRF(handleExtendToken(s))))
	mux.HandleFunc("DELETE /tokens/{id}/purge", requireSession(s, requireCSRF(handlePurgeToken(s))))

	// A consumer token's own scope is narrower than a write token's, so
	// letting a write-token holder mint or manage one is a narrowing
	// delegation, not an escalation (ADR 24, alrayyes/hush-hush#467) -
	// unlike /tokens above, which stays session-only since minting a
	// *write* token from a write token would be the escalating case.
	mux.HandleFunc("POST /consumer-tokens", requireWriteAccess(s, true, handleCreateConsumerToken(s)))
	mux.HandleFunc("GET /consumer-tokens", requireWriteAccess(s, false, handleListConsumerTokens(s)))
	mux.HandleFunc("DELETE /consumer-tokens/{id}", requireWriteAccess(s, true, handleRevokeConsumerToken(s)))
	mux.HandleFunc("POST /consumer-tokens/{id}/rotate", requireWriteAccess(s, true, handleRotateConsumerToken(s)))
	mux.HandleFunc("POST /consumer-tokens/{id}/extend", requireSession(s, requireCSRF(handleExtendConsumerToken(s))))
	mux.HandleFunc("DELETE /consumer-tokens/{id}/purge", requireWriteAccess(s, true, handlePurgeConsumerToken(s)))
}

// requireWriteAccess rejects a request unless it carries a valid write
// bearer token OR a valid session - two independent, equally valid
// credentials for /objects (openspec/changes/web-ui/design.md's
// "/objects accepts a valid session" decision; the web UI holds a
// session, never a bearer token, and this is what lets its secrets
// overview work at all). requireCSRFForSession additionally requires a
// session's own CSRF token on a state-changing request authenticated by
// session - never checked for a bearer-token-authenticated one, which has
// no session or CSRF token to present.
func requireWriteAccess(s objectStore, requireCSRFForSession bool, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		tokenID, validToken, err := bearerTokenID(r, s)
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		if validToken {
			// tokens-last-used-at/proposal.md: the same signal
			// webauthn_credentials' own last_used_at already gives an
			// admin for a passkey, recorded the same way audit logging
			// is - a failure here fails the request rather than
			// silently going stale.
			if err := s.UpdateWriteTokenUsage(r.Context(), tokenID, time.Now().UTC().Format(time.RFC3339)); err != nil {
				writeInternalError(w, r, err)

				return
			}

			next(w, r.WithContext(context.WithValue(r.Context(), tokenContextKey{}, tokenID)))

			return
		}

		sess, ok := validSession(r, s)
		if !ok {
			writeError(w, r, http.StatusUnauthorized, "missing or invalid bearer token or session")

			return
		}

		if requireCSRFForSession && (sess.CSRFToken == "" || r.Header.Get("X-CSRF-Token") != sess.CSRFToken) {
			writeError(w, r, http.StatusUnauthorized, "missing or invalid CSRF token")

			return
		}

		next(w, r.WithContext(context.WithValue(r.Context(), sessionContextKey{}, sess)))
	}
}

// consumerTokenContextKey is the context key requireReadAccess stores a
// consumer-token-authenticated request's (id, consumer) under, mirroring
// tokenContextKey/sessionContextKey for the other two read credentials.
type consumerTokenContextKey struct{}

// consumerTokenAuth is what requireReadAccess stores under
// consumerTokenContextKey - handleGetObject needs consumer to check the
// requested object's used_by list, and id to attribute the audit log
// entry and record usage.
type consumerTokenAuth struct {
	id       string
	consumer string
}

// requireReadAccess authenticates the reads of one object against a write
// bearer token, an admin session, or a consumer read token, in that
// order (openspec/changes/consumer-read-tokens/design.md's "authorizes
// inside the handler, not via a boolean-flag middleware like
// requireWriteAccess" decision). Unlike requireWriteAccess, it doesn't
// decide per-object authorization itself - a consumer token's scope
// check depends on the specific object being requested, so it happens in
// next, once that object's used_by list is known. A write token or
// session, once validated here, is trusted for any object, same as
// today.
func requireReadAccess(s objectStore, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		tokenID, validToken, err := bearerTokenID(r, s)
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		if validToken {
			if err := s.UpdateWriteTokenUsage(r.Context(), tokenID, time.Now().UTC().Format(time.RFC3339)); err != nil {
				writeInternalError(w, r, err)

				return
			}

			next(w, r.WithContext(context.WithValue(r.Context(), tokenContextKey{}, tokenID)))

			return
		}

		if sess, ok := validSession(r, s); ok {
			next(w, r.WithContext(context.WithValue(r.Context(), sessionContextKey{}, sess)))

			return
		}

		ctx, ok, err := consumerTokenReadContext(r, s)
		if err != nil {
			writeInternalError(w, r, err)

			return
		}

		if ok {
			next(w, r.WithContext(ctx))

			return
		}

		writeError(w, r, http.StatusUnauthorized, "missing or invalid bearer token or session")
	}
}

// consumerTokenReadContext checks r's Authorization header for a
// currently valid consumer token and, if found, returns r's context
// extended with the authenticated (id, consumer) pair under
// consumerTokenContextKey - split out of requireReadAccess to keep that
// function's own branching flat.
func consumerTokenReadContext(r *http.Request, s objectStore) (context.Context, bool, error) {
	got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || got == "" {
		return nil, false, nil
	}

	id, consumer, valid, err := s.AuthenticateConsumerToken(r.Context(), got)
	if err != nil {
		return nil, false, fmt.Errorf("authenticate consumer token: %w", err)
	}

	if !valid {
		return nil, false, nil
	}

	if err := s.UpdateConsumerTokenUsage(r.Context(), id, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return nil, false, fmt.Errorf("update consumer token usage: %w", err)
	}

	return context.WithValue(r.Context(), consumerTokenContextKey{}, consumerTokenAuth{id: id, consumer: consumer}), true, nil
}

// bearerTokenID reports r's bearer token's id if it carries a currently
// valid one - false (with no error) for a missing or unknown one, an
// error only for a genuine lookup failure. The id is what lets a
// resulting audit log entry attribute the write to that specific token
// (audit-log/spec.md's "Verified actor attribution" requirement).
func bearerTokenID(r *http.Request, s objectStore) (id string, valid bool, err error) {
	got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || got == "" {
		return "", false, nil
	}

	id, valid, err = s.AuthenticateWriteToken(r.Context(), got)
	if err != nil {
		return "", false, fmt.Errorf("authenticate write token: %w", err)
	}

	return id, valid, nil
}

// validSession returns r's session if it carries a valid, unexpired one.
func validSession(r *http.Request, s objectStore) (store.Session, bool) {
	id, ok := sessionFromCookie(r)
	if !ok {
		return store.Session{}, false
	}

	sess, err := s.GetSession(r.Context(), id)
	if err != nil {
		return store.Session{}, false
	}

	return sess, true
}

// tokenContextKey is the context key requireWriteAccess stores a
// bearer-authenticated request's token id under, mirroring
// sessionContextKey for the session-authenticated path.
type tokenContextKey struct{}

// actorFrom returns the verified actor (type, id) that authenticated r -
// a session or token id put in context by requireWriteAccess or
// requireSession, or both empty when neither did (an unauthenticated
// read).
func actorFrom(r *http.Request) (actorType, actorID string) {
	if _, ok := r.Context().Value(sessionContextKey{}).(store.Session); ok {
		return "session", string(adminUserID)
	}

	if id, ok := r.Context().Value(tokenContextKey{}).(string); ok {
		return "token", id
	}

	if auth, ok := r.Context().Value(consumerTokenContextKey{}).(consumerTokenAuth); ok {
		return "consumer_token", auth.id
	}

	return "", ""
}

// callerFrom returns the caller's self-presented identity, or "" if none
// was given. X-Caller is a courtesy label, not a verified identity -
// api/openapi.yaml's `caller` parameter.
func callerFrom(r *http.Request) string {
	return r.Header.Get("X-Caller")
}

// sourceIPFrom returns the immediate TCP peer's address, with any port
// stripped - r.RemoteAddr, unlike X-Caller, is never self-reported.
//
// This service isn't deployed behind a reverse proxy or load balancer, so
// there's no X-Forwarded-For (or similar) support here yet: trusting that
// header without knowing which upstream hop to trust it from would let any
// caller spoof its own recorded IP, trading one spoofable value for
// another. Add it once a real deployment needs it, scoped to the actual
// proxy in front of it.
func sourceIPFrom(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}

	return host
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError writes the Error body every documented 4xx response carries
// (components.schemas.Error in api/openapi.yaml) and logs it at Warn - a
// bad payload, a missing token, an unknown id, or a conflicting write is
// the caller's own mistake, one the service handles and moves past, not a
// failure to investigate. Only method, path, and status go in the log
// line: nothing here ever carries the Authorization header or request
// body a caller sent.
func writeError(w http.ResponseWriter, r *http.Request, status int, msg string) {
	slog.WarnContext(r.Context(), "request rejected",
		"method", r.Method, "path", r.URL.Path, "status", status, "reason", msg)
	writeJSON(w, status, Error{Error: msg})
}

// writeInternalError logs err at Error level and writes a generic 500 - the
// client gets no detail on a failure that's this service's own, but an
// operator needs the real cause, which the generic body never carries.
func writeInternalError(w http.ResponseWriter, r *http.Request, err error) {
	slog.ErrorContext(r.Context(), "internal error",
		"method", r.Method, "path", r.URL.Path, "error", err)
	writeJSON(w, http.StatusInternalServerError, Error{Error: "internal error"})
}

// readinessFor is the Readiness the caller gave the mux, or a default around
// the store.
func readinessFor(o muxOptions, s readinessChecker) *Readiness {
	if o.readiness != nil {
		return o.readiness
	}

	return NewReadiness(s)
}

// registerRecoverRoutes wires the calls that sign the owner in with the
// recovery phrase. They need no session: the phrase is the credential.
func registerRecoverRoutes(mux limitedMux, s objectStore, wa *webauthn.WebAuthn, now func() time.Time) {
	if now == nil {
		now = time.Now
	}

	ids, err := newRecoveryIDs(now)
	if err != nil {
		panic(err) // no randomness at start-up means nothing here can be trusted
	}

	mux.HandleFunc("POST /auth/recover/begin", handleBeginRecover(ids))
	mux.HandleFunc("POST /auth/recover/prove", handleProveRecover(s, wa, ids))
	mux.HandleFunc("POST /auth/recover/complete", handleCompleteRecover(s, wa))
}

// registerOwnerAuthRoutes wires the status and identity reads and the two calls
// that replace the recovery phrase.
func registerOwnerAuthRoutes(mux limitedMux, s objectStore, wa *webauthn.WebAuthn) {
	mux.HandleFunc("POST /auth/recovery-phrase/begin", requireSession(s, requireCSRF(handleBeginPhraseReplace(s, wa))))
	mux.HandleFunc("PUT /auth/recovery-phrase", requireSession(s, requireCSRF(handleReplacePhrase(s, wa))))
	mux.HandleFunc("GET /auth/status", handleAuthStatus(s))
	mux.HandleFunc("GET /auth/identity", requireWriteAccess(s, false, handleAuthIdentity(s)))
}
