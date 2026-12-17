// Command gen writes api/openapi.sdk.yaml from api/openapi.yaml. Run it from
// the repository root: go run ./internal/sdkspec/gen
package main

import (
	"fmt"
	"os"

	"github.com/alrayyes/hush-hush/internal/sdkspec"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "sdkspec:", err)
		os.Exit(1)
	}
}

func run() error {
	source, err := os.ReadFile("api/openapi.yaml")
	if err != nil {
		return fmt.Errorf("read api/openapi.yaml: %w", err)
	}

	out, err := sdkspec.Filter(source)
	if err != nil {
		return fmt.Errorf("filter spec: %w", err)
	}

	if err := os.WriteFile("api/openapi.sdk.yaml", out, 0o644); err != nil { //nolint:gosec // a committed spec, world-readable
		return fmt.Errorf("write api/openapi.sdk.yaml: %w", err)
	}

	return nil
}
