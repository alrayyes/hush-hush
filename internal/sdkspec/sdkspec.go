// Package sdkspec writes the spec the SDKs are generated from: api/openapi.yaml
// without the operations no SDK caller can use.
//
// An operation marked x-sdk-excluded (with its reason as the value) is left
// out, then everything only it used: schemas, parameters, responses, headers,
// security schemes and tags. The SDK repos read the result, so a change to a
// browser-only operation leaves it byte-identical and releases no SDK.
package sdkspec

import (
	"bytes"
	"errors"
	"fmt"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

const excludedKey = "x-sdk-excluded"

const header = `# Generated from api/openapi.yaml by "go run ./internal/sdkspec/gen". Do not edit.
# It is the spec the SDKs are generated from: operations marked
# x-sdk-excluded, and what only they used, are left out.
`

// ErrNoPaths and ErrNoReason are what Filter refuses a spec for.
var (
	ErrNoPaths  = errors.New("spec has no paths")
	ErrNoReason = errors.New("x-sdk-excluded needs a reason")
)

var methods = []string{"get", "put", "post", "delete", "options", "head", "patch", "trace"}

// Filter returns the SDK spec for the given OpenAPI document.
func Filter(source []byte) ([]byte, error) {
	var doc yaml.Node
	if err := yaml.Unmarshal(source, &doc); err != nil {
		return nil, fmt.Errorf("parse spec: %w", err)
	}

	root := doc.Content[0]
	paths := get(root, "paths")
	if paths == nil {
		return nil, ErrNoPaths
	}

	if err := dropExcluded(paths); err != nil {
		return nil, err
	}

	pruneComponents(root)
	pruneTags(root, paths)

	root.HeadComment = ""
	if len(root.Content) > 0 {
		root.Content[0].HeadComment = ""
	}

	var buf bytes.Buffer
	buf.WriteString(header)

	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(&doc); err != nil {
		return nil, fmt.Errorf("write spec: %w", err)
	}
	if err := enc.Close(); err != nil {
		return nil, fmt.Errorf("write spec: %w", err)
	}

	return buf.Bytes(), nil
}

// get returns the value under key in a mapping node, or nil.
func get(m *yaml.Node, key string) *yaml.Node {
	if m == nil || m.Kind != yaml.MappingNode {
		return nil
	}
	for i := 0; i+1 < len(m.Content); i += 2 {
		if m.Content[i].Value == key {
			return m.Content[i+1]
		}
	}

	return nil
}

func remove(m *yaml.Node, key string) {
	for i := 0; i+1 < len(m.Content); i += 2 {
		if m.Content[i].Value == key {
			m.Content = slices.Delete(m.Content, i, i+2)

			return
		}
	}
}

func dropExcluded(paths *yaml.Node) error {
	var keep []*yaml.Node

	for i := 0; i+1 < len(paths.Content); i += 2 {
		item := paths.Content[i+1]

		left, err := dropExcludedMethods(item)
		if err != nil {
			return err
		}
		if left > 0 {
			keep = append(keep, paths.Content[i], item)
		}
	}

	paths.Content = keep

	return nil
}

// dropExcludedMethods removes the excluded operations from one path item and
// returns how many operations are left.
func dropExcludedMethods(item *yaml.Node) (int, error) {
	left := 0

	for _, method := range methods {
		op := get(item, method)
		if op == nil {
			continue
		}

		reason := get(op, excludedKey)
		if reason == nil {
			left++

			continue
		}
		if strings.TrimSpace(reason.Value) == "" {
			return 0, fmt.Errorf("%s: %w", operationID(op), ErrNoReason)
		}
		remove(item, method)
	}

	return left, nil
}

func operationID(op *yaml.Node) string {
	if n := get(op, "operationId"); n != nil {
		return n.Value
	}

	return ""
}

// pruneComponents keeps only the components the remaining paths reach, by
// $ref (followed through other components) or, for security schemes, by name.
func pruneComponents(root *yaml.Node) {
	components := get(root, "components")
	if components == nil {
		return
	}

	used := map[string]bool{} // "schemas/Page"
	schemes := map[string]bool{}

	walkRefs(get(root, "paths"), components, used, schemes)
	walkRefs(get(root, "webhooks"), components, used, schemes)
	collectSchemes(get(root, "security"), schemes)

	var kinds []*yaml.Node
	for i := 0; i+1 < len(components.Content); i += 2 {
		kind, section := components.Content[i], components.Content[i+1]
		section.Content = keepUsed(kind.Value, section, used, schemes)

		if len(section.Content) > 0 {
			kinds = append(kinds, kind, section)
		}
	}
	components.Content = kinds
}

// walkRefs records every component node reaches, following a reference into
// the component it names, and every security scheme a requirement names.
func walkRefs(node, components *yaml.Node, used, schemes map[string]bool) {
	if node == nil {
		return
	}

	if node.Kind == yaml.MappingNode {
		for i := 0; i+1 < len(node.Content); i += 2 {
			key, value := node.Content[i], node.Content[i+1]

			switch {
			case key.Value == "$ref" && value.Kind == yaml.ScalarNode:
				followRef(value.Value, components, used, schemes)
			case key.Value == "security":
				collectSchemes(value, schemes)
			}
		}
	}

	for _, child := range node.Content {
		walkRefs(child, components, used, schemes)
	}
}

func followRef(ref string, components *yaml.Node, used, schemes map[string]bool) {
	kind, name, ok := componentRef(ref)
	if !ok || used[kind+"/"+name] {
		return
	}

	used[kind+"/"+name] = true
	walkRefs(get(get(components, kind), name), components, used, schemes)
}

func keepUsed(kind string, section *yaml.Node, used, schemes map[string]bool) []*yaml.Node {
	var keep []*yaml.Node

	for j := 0; j+1 < len(section.Content); j += 2 {
		name := section.Content[j].Value

		inUse := used[kind+"/"+name]
		if kind == "securitySchemes" {
			inUse = schemes[name]
		}
		if inUse {
			keep = append(keep, section.Content[j], section.Content[j+1])
		}
	}

	return keep
}

func componentRef(ref string) (kind, name string, ok bool) {
	rest, found := strings.CutPrefix(ref, "#/components/")
	if !found {
		return "", "", false
	}
	kind, name, found = strings.Cut(rest, "/")
	name, _, _ = strings.Cut(name, "/") // a ref into a schema's own parts

	return kind, name, found
}

func collectSchemes(security *yaml.Node, into map[string]bool) {
	if security == nil || security.Kind != yaml.SequenceNode {
		return
	}
	for _, requirement := range security.Content {
		for i := 0; i+1 < len(requirement.Content); i += 2 {
			into[requirement.Content[i].Value] = true
		}
	}
}

func pruneTags(root, paths *yaml.Node) {
	tags := get(root, "tags")
	if tags == nil {
		return
	}

	used := map[string]bool{}
	for i := 1; i < len(paths.Content); i += 2 {
		for _, method := range methods {
			for _, tag := range contentOf(get(get(paths.Content[i], method), "tags")) {
				used[tag.Value] = true
			}
		}
	}

	var keep []*yaml.Node
	for _, tag := range tags.Content {
		if n := get(tag, "name"); n != nil && used[n.Value] {
			keep = append(keep, tag)
		}
	}
	tags.Content = keep
}

func contentOf(n *yaml.Node) []*yaml.Node {
	if n == nil {
		return nil
	}

	return n.Content
}
