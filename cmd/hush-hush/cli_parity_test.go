package main

import (
	"slices"
	"sort"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/require"
)

// An API operation on a token or a web-only owner feature is reachable through
// a `hush-hush token` subcommand, or the spec says why it is not. A new token
// operation with neither fails here and names the operation, the way
// internal/api/mcp_parity_test.go does for MCP.
//
// cliTokenCommand maps an operation to its subcommand. An operation that has
// no command on purpose carries x-cli-excluded in api/openapi.yaml, with the
// reason as its value, so a reader of the API sees the omission beside the
// operation.
//
// Objects, consumers, the audit log, health and /mcp are not checked: the
// object client is the separate hush-hush-cli, and this binary is the server
// and its owner commands.
//
// This checks names, not behaviour: the command tests check what each does.

var cliTokenCommand = map[string]string{
	"createToken": "issue",
	"listTokens":  "list",
	"revokeToken": "revoke",
	"rotateToken": "rotate",
	"extendToken": "extend",
	"purgeToken":  "purge",
}

var cliCheckedTags = []string{"tokens", "auth", "credentials", "preferences"}

func checkedOperations(t *testing.T) (ids []string, excluded map[string]string) {
	t.Helper()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)

	excluded = map[string]string{}

	for _, item := range doc.Paths.Map() {
		for _, op := range item.Operations() {
			if !slices.ContainsFunc(op.Tags, func(tag string) bool {
				return slices.Contains(cliCheckedTags, tag)
			}) {
				continue
			}

			ids = append(ids, op.OperationID)

			if reason, ok := op.Extensions["x-cli-excluded"]; ok {
				text, isText := reason.(string)
				require.True(t, isText && text != "", "%s: x-cli-excluded needs a reason", op.OperationID)
				excluded[op.OperationID] = text
			}
		}
	}

	sort.Strings(ids)

	return ids, excluded
}

func tokenSubcommands() []string {
	var names []string

	for _, c := range newTokenCmd().Commands() {
		names = append(names, c.Name())
	}

	return names
}

func TestEveryTokenOperationHasACommandOrAReason(t *testing.T) {
	t.Parallel()

	ids, excluded := checkedOperations(t)

	for _, id := range ids {
		if _, ok := cliTokenCommand[id]; ok {
			continue
		}

		require.Contains(t, excluded, id,
			"%s has no `hush-hush token` subcommand: map it in cliTokenCommand or add x-cli-excluded to the spec", id)
	}
}

func TestEveryMappedTokenCommandExists(t *testing.T) {
	t.Parallel()

	names := tokenSubcommands()

	for id, name := range cliTokenCommand {
		require.Contains(t, names, name, "%s maps to `token %s`, which doesn't exist", id, name)
	}
}

func TestAnOperationIsNeverBothMappedAndExcluded(t *testing.T) {
	t.Parallel()

	_, excluded := checkedOperations(t)

	for id := range cliTokenCommand {
		require.NotContains(t, excluded, id, "%s has a command and an x-cli-excluded reason", id)
	}
}

func TestEveryTokenSubcommandIsMapped(t *testing.T) {
	t.Parallel()

	mapped := make([]string, 0, len(cliTokenCommand))
	for _, name := range cliTokenCommand {
		mapped = append(mapped, name)
	}

	for _, name := range tokenSubcommands() {
		require.Contains(t, mapped, name, "`token %s` has no API operation in cliTokenCommand", name)
	}
}
