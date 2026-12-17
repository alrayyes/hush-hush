package api_test

import (
	"slices"
	"sort"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/require"
)

// An operation a personal API token can't reach, or that streams, is no use to
// an SDK caller. It carries x-sdk-excluded in the spec, with the reason as its
// value, so it stays out of api/openapi.sdk.yaml and a change to it releases no
// SDK. An operation that looks like one of those but is meant for SDKs says why
// with x-sdk-included. The spec is where a reader of the API looks, so both
// live beside the operation.
//
// What an SDK caller reaches is what a bearer token reaches: bearerAuth, or
// consumerBearerAuth for the reads a consumer token may do.
var sdkSchemes = []string{"bearerAuth", "consumerBearerAuth"}

func reachableBySDK(doc *openapi3.T, op *openapi3.Operation) bool {
	security := doc.Security
	if op.Security != nil {
		security = *op.Security
	}

	for _, requirement := range security {
		for name := range requirement {
			if slices.Contains(sdkSchemes, name) {
				return true
			}
		}
	}

	return false
}

func streams(op *openapi3.Operation) bool {
	for _, response := range op.Responses.Map() {
		if response.Value == nil {
			continue
		}
		if _, ok := response.Value.Content["text/event-stream"]; ok {
			return true
		}
	}

	return false
}

func hasMarker(t *testing.T, op *openapi3.Operation, key string) bool {
	t.Helper()

	value, ok := op.Extensions[key]
	if !ok {
		return false
	}

	text, isText := value.(string)
	require.True(t, isText && text != "", "%s: %s needs a reason", op.OperationID, key)

	return true
}

func TestEveryNonSDKOperationIsMarkedOrSaysWhyNot(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	var unmarked, both []string
	for _, item := range doc.Paths.Map() {
		for _, op := range item.Operations() {
			excluded := hasMarker(t, op, "x-sdk-excluded")
			included := hasMarker(t, op, "x-sdk-included")

			if excluded && included {
				both = append(both, op.OperationID)
			}
			if (!reachableBySDK(doc, op) || streams(op)) && !excluded && !included {
				unmarked = append(unmarked, op.OperationID)
			}
		}
	}
	sort.Strings(unmarked)

	require.Empty(t, both, "an operation is either excluded from the SDKs or included on purpose")
	require.Empty(t, unmarked,
		"no bearer token reaches it, or it streams: add x-sdk-excluded with a reason, or x-sdk-included saying why an SDK needs it")
}

func TestAnSDKExcludedOperationIsNotOneABearerTokenReaches(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	var wrong []string
	for _, item := range doc.Paths.Map() {
		for _, op := range item.Operations() {
			excluded := hasMarker(t, op, "x-sdk-excluded")
			if excluded && reachableBySDK(doc, op) && !streams(op) {
				wrong = append(wrong, op.OperationID)
			}
		}
	}

	require.Empty(t, wrong, "a bearer token reaches it, so an SDK caller can too: drop x-sdk-excluded")
}
