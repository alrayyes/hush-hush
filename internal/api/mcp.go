package api

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Sentinels rather than errors constructed inline (go-lint.md's err113) -
// each is a tool-level error a caller sees verbatim, so the message is
// also the whole point of the value.
var (
	errMCPInternal             = errors.New("internal error")
	errMCPSlugAndValueRequired = errors.New("slug and value are required")
	errMCPValueRequired        = errors.New("value is required")
	errMCPValueNotBase64       = errors.New("value must be base64-encoded")
	errMCPObjectAlreadyExists  = errors.New("object already exists")
	errMCPUnknownObject        = errors.New("unknown object")
)

// mcpSelector holds a tool's input to its field limits and turns its optional
// id or consumer into the store option that picks a variant, as selectorFrom
// does for the HTTP routes.
func mcpSelector(in any, id, consumer string) ([]store.ObjectOption, error) {
	if err := checkLimits(in); err != nil {
		return nil, err
	}

	switch {
	case id != "" && consumer != "":
		return nil, errIDAndConsumer
	case id != "":
		if !objectIDPattern.MatchString(id) {
			return nil, errInvalidObjectID
		}

		return []store.ObjectOption{store.WithID(id)}, nil
	case consumer != "":
		return []store.ObjectOption{store.ForConsumer(consumer)}, nil
	}

	return nil, nil
}

// mcpLookupError is what a tool answers when a lookup or write by name fails:
// the same three outcomes the HTTP handlers map to 404 and 409, or an internal
// error it logs.
func mcpLookupError(ctx context.Context, tool string, err error) error {
	switch {
	case errors.Is(err, store.ErrNotFound):
		return errMCPUnknownObject
	case errors.Is(err, store.ErrAmbiguousSlug):
		return errAmbiguousName
	case errors.Is(err, store.ErrVariantConflict):
		return conflictErr(err, errVariantConflict)
	default:
		return mcpInternalError(ctx, tool, err)
	}
}

// checkMCPInput holds a tool's input to its field limits, then turns its
// base64 text into the sealed value, refusing text that isn't base64 and a
// value over MaxValueBytes.
func checkMCPInput(in any, text string) ([]byte, error) {
	if err := checkLimits(in); err != nil {
		return nil, err
	}

	value, err := base64.StdEncoding.DecodeString(text)
	if err != nil {
		return nil, errMCPValueNotBase64
	}

	if len(value) > MaxValueBytes {
		return nil, errValueTooLarge
	}

	return value, nil
}

// mcpInjectInput is the "inject" tool's input - CreateObjectRequest's
// fields, except Value is base64 text rather than []byte.
//
// CreateObjectRequest/UpdateObjectRequest aren't reused directly here the
// way ObjectMetadata is for tool output: the MCP SDK infers a tool's JSON
// Schema straight from the Go type (google/jsonschema-go), which has no
// special case for []byte the way encoding/json's own marshaling does. A
// []byte field infers as a JSON array of integers, not the base64 string
// it actually decodes from on the wire, and the SDK validates a call's
// arguments against that inferred schema before this handler ever sees
// them - a real base64 argument fails that validation outright. A plain
// string field, decoded by hand, sidesteps the mismatch.
type mcpInjectInput struct {
	Slug        string   `json:"slug" maxLength:"128" jsonschema:"the object's new caller-facing slug: letters, digits, _ and -, starting with a letter or digit"`
	Value       string   `json:"value" jsonschema:"the sealed (age) ciphertext, base64-encoded"`
	UsedBy      []string `json:"used_by,omitempty" maxItems:"100" maxLength:"128" jsonschema:"consumers to record against the object"`
	Description string   `json:"description,omitempty" maxLength:"1000" jsonschema:"a human-readable note about the object"`
	Tags        []string `json:"tags,omitempty" jsonschema:"labels for grouping, lowercase a-z 0-9 . _ / -, at most 10"`
}

// mcpGetInput is the "get" tool's input - just the object's slug, the same
// single value api/openapi.yaml's getObject documents.
type mcpGetInput struct {
	Slug     string `json:"slug" maxLength:"128" jsonschema:"the object's slug"`
	ID       string `json:"id,omitempty" maxLength:"36" jsonschema:"the object's UUID, to pick one variant when the slug has several"`
	Consumer string `json:"consumer,omitempty" maxLength:"128" jsonschema:"a consumer, to pick the one variant whose consumers include it; use it instead of id"`
}

// mcpGetOutput is the "get" tool's output - the sealed ciphertext exactly
// as stored (ADR 0006: one value, never a bundled file), base64-encoded
// for the same reason mcpInjectInput's Value is.
type mcpGetOutput struct {
	Value string `json:"value" jsonschema:"the object's sealed ciphertext, base64-encoded"`
}

// mcpUpdateInput is the "update" tool's input - UpdateObjectRequest's
// fields plus the slug (the HTTP PUT takes it from the URL path instead),
// Value base64-encoded for the same reason mcpInjectInput's is.
type mcpUpdateInput struct {
	Slug     string    `json:"slug" maxLength:"128" jsonschema:"the object's slug"`
	ID       string    `json:"id,omitempty" maxLength:"36" jsonschema:"the object's UUID, to pick one variant when the slug has several"`
	Consumer string    `json:"consumer,omitempty" maxLength:"128" jsonschema:"a consumer, to pick the one variant whose consumers include it; use it instead of id"`
	Value    string    `json:"value" jsonschema:"the new sealed ciphertext, base64-encoded"`
	UsedBy   *[]string `json:"used_by,omitempty" maxItems:"100" maxLength:"128" jsonschema:"replaces the object's recorded consumers; omit to leave them unchanged"`
	Tags     *[]string `json:"tags,omitempty" jsonschema:"replaces the object's tags; an empty list clears them; omit to leave them unchanged"`
}

// mcpEditInput is the "edit" tool's input - PatchObjectRequest's fields plus
// the slug the HTTP PATCH takes from its path. new_slug is the rename, since
// slug already names the object being edited.
type mcpEditInput struct {
	Slug        string    `json:"slug" maxLength:"128" jsonschema:"the object's current slug"`
	ID          string    `json:"id,omitempty" maxLength:"36" jsonschema:"the object's UUID, to pick one variant when the slug has several"`
	Consumer    string    `json:"consumer,omitempty" maxLength:"128" jsonschema:"a consumer, to pick the one variant whose consumers include it; use it instead of id"`
	NewSlug     *string   `json:"new_slug,omitempty" maxLength:"128" jsonschema:"renames the object, every variant of it; omit to keep the slug"`
	Description *string   `json:"description,omitempty" maxLength:"1000" jsonschema:"replaces the description; an empty string clears it; omit to leave it unchanged"`
	Tags        *[]string `json:"tags,omitempty" jsonschema:"replaces the object's tags; an empty list clears them; omit to leave them unchanged"`
}

// mcpDeleteInput is the "delete" tool's input - just the object's slug.
type mcpDeleteInput struct {
	Slug     string `json:"slug" maxLength:"128" jsonschema:"the object's slug"`
	ID       string `json:"id,omitempty" maxLength:"36" jsonschema:"the object's UUID, to pick one variant when the slug has several"`
	Consumer string `json:"consumer,omitempty" maxLength:"128" jsonschema:"a consumer, to pick the one variant whose consumers include it; use it instead of id"`
}

// mcpUsedByInput is the "used_by" tool's input - the object's slug and the
// optional variant id, as GET /objects/{slug}/used-by takes them.
type mcpUsedByInput struct {
	Slug     string `json:"slug" maxLength:"128" jsonschema:"the object's slug"`
	ID       string `json:"id,omitempty" maxLength:"36" jsonschema:"the object's UUID, to pick one variant when the slug has several"`
	Consumer string `json:"consumer,omitempty" maxLength:"128" jsonschema:"a consumer, to pick the one variant whose consumers include it; use it instead of id"`
}

// mcpDeleteOutput confirms a delete happened, since the HTTP DELETE's 204
// has nothing for a tool call to echo back.
type mcpDeleteOutput struct {
	Deleted bool `json:"deleted"`
}

// mcpListInput is the "list" tool's input, mirroring GET /objects's
// slug, used_by and tag query parameters.
type mcpListInput struct {
	Slug   string   `json:"slug,omitempty" maxLength:"128" jsonschema:"restrict to the objects with exactly this slug, every variant of it"`
	UsedBy string   `json:"used_by,omitempty" maxLength:"128" jsonschema:"restrict to objects whose recorded used_by lineage includes this consumer"`
	Tag    []string `json:"tag,omitempty" jsonschema:"restrict to objects carrying every one of these tags, at most 10"`
	// Limit and Offset page the result like GET /objects does. They're pointers
	// so a client that sends neither gets the first page, and one that sends 0
	// is refused rather than read as absent.
	Limit  *int `json:"limit,omitempty" jsonschema:"how many objects to return, 1 to 500; 50 when left out"`
	Offset *int `json:"offset,omitempty" jsonschema:"how many objects to skip; add the number you got to read the next page"`
}

// handleMCP serves the MCP endpoint (alrayyes/hush-hush#346) - inject/get/
// update/delete/list tools mirroring hush-hush-cli's own operations, over
// the same bearer-token-or-session gate requireWriteAccess already applies
// to every other write route (docs/adr/0019-mcp-endpoint.md). Gating every
// tool uniformly, including get and list, is stricter than those
// operations' plain HTTP auth - get also takes a consumer read token - but
// the ticket's own framing is one authenticated MCP session doing all five
// operations, not per-tool auth rules.
//
// A fresh *mcp.Server is built per HTTP request (Stateless mode - no
// long-lived MCP session to track for a simple CRUD tool call), with each
// tool handler closing over the actor/caller/source-IP already computed
// from r, exactly as every HTTP handler in this package already does via
// actorFrom/callerFrom/sourceIPFrom - not relying on the SDK threading
// context values into a tool handler's own ctx.
func handleMCP(s objectStore, version string) http.HandlerFunc {
	handler := mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		return newMCPServer(s, version, r)
	}, &mcp.StreamableHTTPOptions{
		Stateless: true,
		// Every tool here is a fast, synchronous CRUD call with nothing to
		// stream - a plain JSON response keeps the wire format the single
		// shape api/openapi.yaml documents, rather than an SSE event the
		// client would have to unwrap for the same one message.
		JSONResponse: true,
	})

	return handler.ServeHTTP
}

// newMCPServer builds the *mcp.Server for one HTTP request, registering
// its tools with handlers bound to that request's already-verified
// actor - requireWriteAccess has already run by the time this is called,
// so r carries the same context values actorFrom/callerFrom read for
// every other handler.
func newMCPServer(s objectStore, version string, r *http.Request) *mcp.Server {
	actorType, actorID := actorFrom(r)
	caller := callerFrom(r)
	sourceIP := sourceIPFrom(r)

	srv := mcp.NewServer(&mcp.Implementation{Name: "hush-hush", Version: version}, nil)

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "inject",
		Description: "Store a new sealed secret object under a slug. value must already be sealed (age) ciphertext - this server never decrypts it.",
	}, mcpInject(s, caller, sourceIP, actorType, actorID))

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "get",
		Description: "Fetch an object's sealed ciphertext exactly as stored - a single value, never a bundled file (ADR 0006).",
	}, mcpGet(s, caller, sourceIP, actorType, actorID))

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "update",
		Description: "Replace an object's sealed value. slug and description stay fixed (use edit to change them); used_by is left unchanged unless given.",
	}, mcpUpdate(s, caller, sourceIP, actorType, actorID))

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "edit",
		Description: "Change an object's description, tags or slug without its sealed value. Send at least one of description, tags and new_slug; a field left out stays as it is.",
	}, mcpEdit(s, caller, sourceIP, actorType, actorID))

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "used_by",
		Description: "List the consumers recorded against an object: what depends on it. Never the sealed value.",
	}, mcpUsedBy(s))

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "delete",
		Description: "Permanently remove an object. A subsequent get for the same slug fails.",
	}, mcpDelete(s, caller, sourceIP, actorType, actorID))

	mcp.AddTool(srv, &mcp.Tool{
		Name:        "list",
		Description: "List stored objects' metadata (id, slug, used_by, tags, description, and when and by whom it was created and updated) - never the sealed value. One page of 50 unless limit says otherwise; the result's text says how many there are in all.",
	}, mcpList(s))

	addMCPConsumerTools(srv, s)
	addMCPAuditLogTool(srv, s)
	addMCPOwnerIdentityTool(srv, s)
	addMCPConsumerTokenTools(srv, s, auditWhoFrom(r))

	return srv
}

// mcpInternalError logs err the same way writeInternalError does for an
// HTTP handler, and returns the same generic message a caller sees - no
// internal detail leaks into a tool result an agent might act on or relay.
func mcpInternalError(ctx context.Context, tool string, err error) error {
	slog.ErrorContext(ctx, "internal error", "tool", tool, "error", err)

	return errMCPInternal
}

// injectValue checks an inject call's slug and sealed value and returns the
// decoded ciphertext: the same checks handleCreateObject makes over HTTP.
func injectValue(in mcpInjectInput) ([]byte, error) {
	if in.Slug == "" || in.Value == "" {
		return nil, errMCPSlugAndValueRequired
	}

	if !validSlug(in.Slug) {
		return nil, errInvalidSlug
	}

	value, err := checkMCPInput(in, in.Value)
	if err != nil {
		return nil, err
	}

	if err := validateAgeCiphertext(value); err != nil {
		return nil, err
	}

	return value, nil
}

// mcpInject is the "inject" tool's handler - the same create operation
// handleCreateObject (create.go) performs over HTTP.
func mcpInject(s objectStore, caller, sourceIP, actorType, actorID string) mcp.ToolHandlerFor[mcpInjectInput, ObjectMetadata] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in mcpInjectInput) (*mcp.CallToolResult, ObjectMetadata, error) {
		value, err := injectValue(in)
		if err != nil {
			return nil, ObjectMetadata{}, err
		}

		tags, err := createTags(in.Tags)
		if err != nil {
			return nil, ObjectMetadata{}, err
		}

		ownerID, err := s.CurrentUserID(ctx)
		if err != nil {
			return nil, ObjectMetadata{}, mcpInternalError(ctx, "inject", err)
		}

		in.UsedBy = uniqueConsumers(in.UsedBy)

		var id string

		err = s.CreateObject(ctx, in.Slug, value, in.UsedBy, in.Description, ownerID, store.WithTags(tags), store.IntoID(&id))
		switch {
		case err == nil:
		case errors.Is(err, store.ErrAlreadyExists):
			return nil, ObjectMetadata{}, conflictErr(err, errMCPObjectAlreadyExists)
		default:
			return nil, ObjectMetadata{}, mcpInternalError(ctx, "inject", err)
		}

		if err := s.RecordAuditLog(ctx, in.Slug, store.AuditActionCreate, caller, sourceIP, actorType, actorID, store.AuditVariant(id)); err != nil {
			return nil, ObjectMetadata{}, mcpInternalError(ctx, "inject", err)
		}

		return nil, ObjectMetadata{ID: id, Slug: in.Slug, UsedBy: in.UsedBy, Tags: tags, Description: in.Description}, nil
	}
}

// mcpGet is the "get" tool's handler - the same fetch handleGetObject
// (get.go) performs over HTTP, except authenticated (this endpoint's
// uniform gating, docs/adr/0019-mcp-endpoint.md), so the resulting audit
// entry carries a verified actor instead of the empty one an unauthenticated
// HTTP GET records.
func mcpGet(s objectStore, caller, sourceIP, actorType, actorID string) mcp.ToolHandlerFor[mcpGetInput, mcpGetOutput] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in mcpGetInput) (*mcp.CallToolResult, mcpGetOutput, error) {
		opts, err := mcpSelector(in, in.ID, in.Consumer)
		if err != nil {
			return nil, mcpGetOutput{}, err
		}

		obj, err := s.GetObject(ctx, in.Slug, opts...)
		if err != nil {
			return nil, mcpGetOutput{}, mcpLookupError(ctx, "get", err)
		}

		if err := s.RecordAuditLog(ctx, in.Slug, store.AuditActionRead, caller, sourceIP, actorType, actorID, store.AuditVariant(obj.ID)); err != nil {
			return nil, mcpGetOutput{}, mcpInternalError(ctx, "get", err)
		}

		return nil, mcpGetOutput{Value: base64.StdEncoding.EncodeToString(obj.Value)}, nil
	}
}

// mcpUpdate is the "update" tool's handler - the same rotate
// handleUpdateObject (update.go) performs over HTTP.
func mcpUpdate(s objectStore, caller, sourceIP, actorType, actorID string) mcp.ToolHandlerFor[mcpUpdateInput, ObjectMetadata] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in mcpUpdateInput) (*mcp.CallToolResult, ObjectMetadata, error) {
		if in.Value == "" {
			return nil, ObjectMetadata{}, errMCPValueRequired
		}

		value, err := checkMCPInput(in, in.Value)
		if err != nil {
			return nil, ObjectMetadata{}, err
		}

		if err := validateAgeCiphertext(value); err != nil {
			return nil, ObjectMetadata{}, err
		}

		opts, err := updateTagOptions(in.Tags)
		if err != nil {
			return nil, ObjectMetadata{}, err
		}

		obj, err := mcpUpdateObject(ctx, s, in, value, opts)
		if err != nil {
			return nil, ObjectMetadata{}, err
		}

		if err := s.RecordAuditLog(ctx, in.Slug, store.AuditActionUpdate, caller, sourceIP, actorType, actorID, store.AuditVariant(obj.ID)); err != nil {
			return nil, ObjectMetadata{}, mcpInternalError(ctx, "update", err)
		}

		return nil, ObjectMetadata{ID: obj.ID, Slug: obj.Slug, UsedBy: obj.UsedBy, Tags: tagsOrEmpty(obj.Tags), Description: obj.Description}, nil
	}
}

// mcpUpdateObject replaces the variant of in's slug that in.ID (or the slug
// alone) names, and reads it back by id, since the update may change which
// consumers name it.
func mcpUpdateObject(ctx context.Context, s objectStore, in mcpUpdateInput, value []byte, opts []store.ObjectOption) (store.Object, error) {
	selector, err := mcpSelector(in, in.ID, in.Consumer)
	if err != nil {
		return store.Object{}, err
	}

	var id string

	opts = append(append(opts, selector...), store.IntoID(&id))
	if err := s.UpdateObject(ctx, in.Slug, value, uniqueConsumersPtr(in.UsedBy), opts...); err != nil {
		return store.Object{}, mcpLookupError(ctx, "update", err)
	}

	obj, err := s.GetObject(ctx, in.Slug, store.WithID(id))
	if err != nil {
		return store.Object{}, mcpInternalError(ctx, "update", err)
	}

	return obj, nil
}

// mcpEdit is the "edit" tool's handler - the same metadata change
// handlePatchObject (patch.go) performs over HTTP.
func mcpEdit(s objectStore, caller, sourceIP, actorType, actorID string) mcp.ToolHandlerFor[mcpEditInput, ObjectMetadata] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in mcpEditInput) (*mcp.CallToolResult, ObjectMetadata, error) {
		selector, err := mcpSelector(in, in.ID, in.Consumer)
		if err != nil {
			return nil, ObjectMetadata{}, err
		}

		patch, err := buildObjectPatch(PatchObjectRequest{Description: in.Description, Slug: in.NewSlug, Tags: in.Tags}, in.Slug)
		if err != nil {
			return nil, ObjectMetadata{}, err
		}

		id, slug, err := s.PatchObject(ctx, in.Slug, patch, selector...)
		if errors.Is(err, store.ErrAlreadyExists) {
			return nil, ObjectMetadata{}, conflictErr(err, errSlugTaken)
		}

		if err != nil {
			return nil, ObjectMetadata{}, mcpLookupError(ctx, "edit", err)
		}

		obj, err := s.GetObject(ctx, slug, store.WithID(id))
		if err != nil {
			return nil, ObjectMetadata{}, mcpInternalError(ctx, "edit", err)
		}

		if err := s.RecordAuditLog(ctx, slug, store.AuditActionUpdate, caller, sourceIP, actorType, actorID, store.AuditVariant(id)); err != nil {
			return nil, ObjectMetadata{}, mcpInternalError(ctx, "edit", err)
		}

		return nil, ObjectMetadata{ID: obj.ID, Slug: obj.Slug, UsedBy: obj.UsedBy, Tags: tagsOrEmpty(obj.Tags), Description: obj.Description}, nil
	}
}

// mcpUsedBy is the "used_by" tool's handler - the same lookup
// handleGetObjectUsedBy (used_by.go) performs over HTTP. No audit entry,
// matching it: only reads of the value are logged.
func mcpUsedBy(s objectStore) mcp.ToolHandlerFor[mcpUsedByInput, UsedBy] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in mcpUsedByInput) (*mcp.CallToolResult, UsedBy, error) {
		opts, err := mcpSelector(in, in.ID, in.Consumer)
		if err != nil {
			return nil, UsedBy{}, err
		}

		obj, err := s.GetObject(ctx, in.Slug, opts...)
		if err != nil {
			return nil, UsedBy{}, mcpLookupError(ctx, "used_by", err)
		}

		usedBy := obj.UsedBy
		if usedBy == nil {
			usedBy = []string{}
		}

		return nil, UsedBy{UsedBy: usedBy}, nil
	}
}

// mcpDelete is the "delete" tool's handler - the same removal
// handleDeleteObject (delete.go) performs over HTTP.
func mcpDelete(s objectStore, caller, sourceIP, actorType, actorID string) mcp.ToolHandlerFor[mcpDeleteInput, mcpDeleteOutput] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in mcpDeleteInput) (*mcp.CallToolResult, mcpDeleteOutput, error) {
		opts, err := mcpSelector(in, in.ID, in.Consumer)
		if err != nil {
			return nil, mcpDeleteOutput{}, err
		}

		var id string

		if err := s.DeleteObject(ctx, in.Slug, append(opts, store.IntoID(&id))...); err != nil {
			return nil, mcpDeleteOutput{}, mcpLookupError(ctx, "delete", err)
		}

		if err := s.RecordAuditLog(ctx, in.Slug, store.AuditActionDelete, caller, sourceIP, actorType, actorID, store.AuditVariant(id)); err != nil {
			return nil, mcpDeleteOutput{}, mcpInternalError(ctx, "delete", err)
		}

		return nil, mcpDeleteOutput{Deleted: true}, nil
	}
}

// mcpList is the "list" tool's handler - the same enumeration
// handleListObjects (list.go) performs over HTTP. No audit entry, matching
// handleListObjects: listing itself isn't logged, only reads/writes of a
// specific object are.
func mcpList(s objectStore) mcp.ToolHandlerFor[mcpListInput, []ObjectMetadata] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in mcpListInput) (*mcp.CallToolResult, []ObjectMetadata, error) {
		if err := checkLimits(in); err != nil {
			return nil, nil, err
		}

		tags, err := tagFilters(in.Tag)
		if err != nil {
			return nil, nil, err
		}

		filter := store.ObjectFilter{Slug: in.Slug, UsedBy: in.UsedBy, Tags: tags}

		limit, offset, err := pageBounds(optionalInt(in.Limit), optionalInt(in.Offset))
		if err != nil {
			return nil, nil, err
		}

		objs, err := s.ListObjects(ctx, filter)
		if err != nil {
			return nil, nil, mcpInternalError(ctx, "list", err)
		}

		total := len(objs)
		objs = objs[min(offset, total):min(offset+limit, total)]

		metadata := make([]ObjectMetadata, len(objs))
		for i, obj := range objs {
			metadata[i] = listedMetadata(obj)
		}

		return pageSummary(len(metadata), total, offset), metadata, nil
	}
}

// optionalInt is a paging input as the query-string form pageBounds reads: ""
// for one that wasn't given.
func optionalInt(v *int) string {
	if v == nil {
		return ""
	}

	return strconv.Itoa(*v)
}

// pageSummary is the text a list result carries beside its array, so a client
// can tell a full list from a page of one: the structured result stays a plain
// array, as the HTTP lists do, and the total has nowhere else to go.
func pageSummary(shown, total, offset int) *mcp.CallToolResult {
	text := fmt.Sprintf("Showing %d of %d objects, from offset %d.", shown, total, offset)
	if next := offset + shown; next < total {
		text += fmt.Sprintf(" Pass offset=%d for the next page.", next)
	}

	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: text}}}
}
