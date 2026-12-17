package api_test

import (
	"encoding/base64"
	"encoding/json"
	"sort"
	"testing"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/require"
)

// The name check in mcp_parity_test.go passes a tool that takes less than its
// operation does. This one reads each mapped operation's query parameters and
// body fields from the spec and looks for them in the tool's input schema.

// mcpFieldName is a spec field a tool takes under another name.
var mcpFieldName = map[string]string{
	"listConsumers.q":     "query",
	"patchObject.slug":    "new_slug",
	"updateConsumer.name": "new_name",
}

// mcpFieldExcluded is a spec field a tool leaves out, with why.
var mcpFieldExcluded = map[string]string{
	"createObject.keep_readable_copy": "The server only echoes it back: the caller seals to the key owner_identity returns.",
	"updateObject.keep_readable_copy": "The server only echoes it back: the caller seals to the key owner_identity returns.",
}

func mcpToolInputs(t *testing.T) map[string]map[string]any {
	t.Helper()

	mux, s := newTestMux(t)
	resp := mcpCall(t, mux, issueToken(t, s), mcpToolsListBody)
	require.Nil(t, resp.Error)

	var result struct {
		Tools []struct {
			Name        string `json:"name"`
			InputSchema struct {
				Properties map[string]any `json:"properties"`
			} `json:"inputSchema"`
		} `json:"tools"`
	}
	require.NoError(t, json.Unmarshal(resp.Result, &result))

	inputs := map[string]map[string]any{}
	for _, tool := range result.Tools {
		inputs[tool.Name] = tool.InputSchema.Properties
	}

	return inputs
}

// specFields is an operation's query parameters and JSON body fields. Path
// parameters are how a tool names its target and headers come with the HTTP
// request, so neither is a field.
func specFields(item *openapi3.PathItem, op *openapi3.Operation) []string {
	var fields []string

	for _, params := range []openapi3.Parameters{item.Parameters, op.Parameters} {
		for _, p := range params {
			if p.Value.In == openapi3.ParameterInQuery {
				fields = append(fields, p.Value.Name)
			}
		}
	}

	if op.RequestBody != nil {
		if body := op.RequestBody.Value.Content.Get("application/json"); body != nil {
			for name := range body.Schema.Value.Properties {
				fields = append(fields, name)
			}
		}
	}

	return fields
}

// fieldsToolLacks names each field of op that tool's input has no place for.
func fieldsToolLacks(tool string, input map[string]any, item *openapi3.PathItem, op *openapi3.Operation) []string {
	var missing []string

	for _, field := range specFields(item, op) {
		key := op.OperationID + "." + field
		if _, excluded := mcpFieldExcluded[key]; excluded {
			continue
		}

		if renamed, ok := mcpFieldName[key]; ok {
			field = renamed
		}

		if _, ok := input[field]; !ok {
			missing = append(missing, tool+" lacks "+field)
		}
	}

	return missing
}

func TestEveryToolTakesItsOperationsFields(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	inputs := mcpToolInputs(t)

	var missing []string
	for _, item := range doc.Paths.Map() {
		for _, op := range item.Operations() {
			if tool, mapped := mcpOperationTool[op.OperationID]; mapped {
				missing = append(missing, fieldsToolLacks(tool, inputs[tool], item, op)...)
			}
		}
	}
	sort.Strings(missing)

	require.Empty(t, missing,
		"add each to the tool's input, or to mcpFieldExcluded with a reason")
}

func TestMCPToolsPickAVariantByConsumer(t *testing.T) {
	t.Parallel()

	for _, tool := range []string{"get", "update", "edit", "delete", "used_by"} {
		t.Run(tool, func(t *testing.T) {
			t.Parallel()

			f := newVariantFixture(t)
			args := map[string]any{"slug": "release_token", "consumer": "d"}

			switch tool {
			case "update":
				args["value"] = sealedFixture
			case "edit":
				args["description"] = "for d"
			}

			result := callTool(t, f.mux, f.write, tool, args)
			require.False(t, result.IsError, "content: %+v", result.Content)
			requireActedOnD(t, f, tool, result)

			args["id"] = f.idD
			both := callTool(t, f.mux, f.write, tool, args)
			require.True(t, both.IsError)
			require.Contains(t, both.Content[0].Text, "not both")
		})
	}
}

// requireActedOnD checks tool read or wrote consumer d's variant, not the
// a/b/c one.
func requireActedOnD(t *testing.T, f variantFixture, tool string, result mcpCallToolResult) {
	t.Helper()

	variant := func(id string) (store.Object, error) {
		return f.s.GetObject(t.Context(), "release_token", store.WithID(id))
	}

	abc, err := variant(f.idABC)
	require.NoError(t, err)
	require.Equal(t, sealedFixture, abc.Value)
	require.Empty(t, abc.Description)

	d, err := variant(f.idD)

	switch tool {
	case "delete":
		require.ErrorIs(t, err, store.ErrNotFound)
	case "update":
		require.NoError(t, err)
		require.Equal(t, sealedFixture, d.Value)
	case "edit":
		require.NoError(t, err)
		require.Equal(t, "for d", d.Description)
	case "get":
		require.Contains(t, string(result.StructuredContent), base64.StdEncoding.EncodeToString(sealedFixtureNew))
	case "used_by":
		require.NotContains(t, string(result.StructuredContent), `"a"`)
		require.Contains(t, string(result.StructuredContent), `"d"`)
	}
}
