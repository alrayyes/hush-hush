package sdkspec_test

import (
	"os"
	"testing"

	"github.com/alrayyes/hush-hush/internal/sdkspec"
	"github.com/stretchr/testify/require"
	"gopkg.in/yaml.v3"
)

const sample = `
openapi: 3.1.0
info: {title: t, version: "1"}
security: []
tags:
  - {name: objects}
  - {name: auth}
paths:
  /objects:
    get:
      operationId: listObjects
      tags: [objects]
      security: [{bearerAuth: []}]
      parameters:
        - $ref: '#/components/parameters/Limit'
      responses:
        "200":
          content:
            application/json:
              schema: {$ref: '#/components/schemas/Page'}
  /auth/login:
    post:
      operationId: login
      tags: [auth]
      x-sdk-excluded: "A browser ceremony."
      security: [{cookieAuth: []}]
      requestBody:
        content:
          application/json:
            schema: {$ref: '#/components/schemas/Assertion'}
      responses:
        "200":
          description: ok
components:
  securitySchemes:
    bearerAuth: {type: http, scheme: bearer}
    cookieAuth: {type: apiKey, in: cookie, name: s}
  parameters:
    Limit: {name: limit, in: query, schema: {type: integer}}
    Unused: {name: x, in: query, schema: {type: integer}}
  schemas:
    Page: {type: object, properties: {item: {$ref: '#/components/schemas/Item'}}}
    Item: {type: object}
    Assertion: {type: object, properties: {inner: {$ref: '#/components/schemas/Inner'}}}
    Inner: {type: object}
`

func filter(t *testing.T, in string) map[string]any {
	t.Helper()

	out, err := sdkspec.Filter([]byte(in))
	require.NoError(t, err)

	var doc map[string]any
	require.NoError(t, yaml.Unmarshal(out, &doc))

	return doc
}

func TestAnExcludedOperationAndWhatOnlyItUsedAreGone(t *testing.T) {
	t.Parallel()

	doc := filter(t, sample)

	paths := doc["paths"].(map[string]any)
	require.Contains(t, paths, "/objects")
	require.NotContains(t, paths, "/auth/login")

	components := doc["components"].(map[string]any)
	schemas := components["schemas"].(map[string]any)
	require.ElementsMatch(t, []string{"Page", "Item"}, keys(schemas), "Assertion and Inner were only used by the excluded operation")
	require.ElementsMatch(t, []string{"Limit"}, keys(components["parameters"].(map[string]any)))
	require.ElementsMatch(t, []string{"bearerAuth"}, keys(components["securitySchemes"].(map[string]any)))

	require.Len(t, doc["tags"], 1)
}

func TestAReferenceIntoASchemaKeepsTheWholeSchemaAndWebhooksCount(t *testing.T) {
	t.Parallel()

	doc := filter(t, `
openapi: 3.1.0
paths:
  /a:
    get:
      operationId: a
      responses:
        "200":
          content:
            application/json:
              schema: {$ref: '#/components/schemas/Foo/properties/bar'}
webhooks:
  hook:
    post:
      operationId: hook
      requestBody:
        content:
          application/json:
            schema: {$ref: '#/components/schemas/Event'}
components:
  schemas:
    Foo: {type: object, properties: {bar: {type: string}}}
    Event: {type: object}
    Unused: {type: object}
`)

	schemas := doc["components"].(map[string]any)["schemas"].(map[string]any)
	require.ElementsMatch(t, []string{"Foo", "Event"}, keys(schemas))
}

func TestAnExcludedOperationNeedsAReason(t *testing.T) {
	t.Parallel()

	_, err := sdkspec.Filter([]byte(`
openapi: 3.1.0
paths:
  /a:
    get:
      operationId: a
      x-sdk-excluded: ""
`))
	require.ErrorIs(t, err, sdkspec.ErrNoReason)
	require.ErrorContains(t, err, "a:")
}

func TestASpecWithNothingExcludedKeepsEveryOperation(t *testing.T) {
	t.Parallel()

	in := `
openapi: 3.1.0
paths:
  /a:
    get: {operationId: a, responses: {"200": {description: ok}}}
`
	paths := filter(t, in)["paths"].(map[string]any)
	require.Contains(t, paths, "/a")
}

func TestTheOutputIsStable(t *testing.T) {
	t.Parallel()

	first, err := sdkspec.Filter([]byte(sample))
	require.NoError(t, err)
	second, err := sdkspec.Filter(first)
	require.NoError(t, err)

	require.Equal(t, string(first), string(second), "filtering the filtered spec changes nothing")
}

// The committed api/openapi.sdk.yaml is what the SDK repos read, so it must be
// what the script writes from api/openapi.yaml. Regenerate it with:
//
//	go run ./internal/sdkspec/gen
func TestTheCommittedSDKSpecIsCurrent(t *testing.T) {
	t.Parallel()

	source, err := os.ReadFile("../../api/openapi.yaml")
	require.NoError(t, err)
	want, err := sdkspec.Filter(source)
	require.NoError(t, err)

	got, err := os.ReadFile("../../api/openapi.sdk.yaml")
	require.NoError(t, err)

	require.Equal(t, string(want), string(got), "run: go run ./internal/sdkspec/gen")
}

func keys(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}

	return out
}
