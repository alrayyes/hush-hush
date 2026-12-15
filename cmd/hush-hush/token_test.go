package main

import (
	"bytes"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/hush-hush/internal/store"
	"github.com/spf13/viper"
	"github.com/stretchr/testify/require"
)

// dbPath points every subcommand under test at the same fresh SQLite file
// - DB_PATH is how a real deployment configures it too, per loadConfig.
func dbPath(t *testing.T) string {
	t.Helper()

	viper.Reset()
	path := t.TempDir() + "/hush-hush.db"
	t.Setenv("DB_PATH", path)

	return path
}

func TestTokenIssueThenListShowsItsDescription(t *testing.T) {
	path := dbPath(t)

	root := newRootCmd()
	root.SetArgs([]string{"token", "issue", "--description", "homelab/vps-docker deploy"})
	var issueOut bytes.Buffer
	root.SetOut(&issueOut)
	require.NoError(t, root.Execute())
	require.Contains(t, issueOut.String(), "token:")

	viper.Reset()
	t.Setenv("DB_PATH", path)
	root = newRootCmd()
	root.SetArgs([]string{"token", "list"})
	var listOut bytes.Buffer
	root.SetOut(&listOut)
	require.NoError(t, root.Execute())
	require.Contains(t, listOut.String(), "homelab/vps-docker deploy")
}

func TestTokenIssueRequiresDescription(t *testing.T) {
	dbPath(t)

	root := newRootCmd()
	root.SetArgs([]string{"token", "issue"})
	root.SetOut(new(bytes.Buffer))
	root.SetErr(new(bytes.Buffer))

	require.Error(t, root.Execute())
}

func TestTokenIssuePrintsATokenTheServerAccepts(t *testing.T) {
	path := dbPath(t)

	root := newRootCmd()
	root.SetArgs([]string{"token", "issue", "--description", "a"})
	var out bytes.Buffer
	root.SetOut(&out)
	require.NoError(t, root.Execute())

	s, err := store.Open(path)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })

	tokens, err := s.ListWriteTokens(t.Context())
	require.NoError(t, err)
	require.Len(t, tokens, 1)
}

func TestTokenRevokeInvalidatesTheToken(t *testing.T) {
	path := dbPath(t)

	s, err := store.Open(path)
	require.NoError(t, err)
	wt, token, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)
	require.NoError(t, s.Close())

	viper.Reset()
	t.Setenv("DB_PATH", path)
	root := newRootCmd()
	root.SetArgs([]string{"token", "revoke", wt.ID})
	require.NoError(t, root.Execute())

	s, err = store.Open(path)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })

	valid, err := s.ValidateWriteToken(t.Context(), token)
	require.NoError(t, err)
	require.False(t, valid)
}

func TestTokenRotateInvalidatesTheOldTokenAndPrintsANewOne(t *testing.T) {
	path := dbPath(t)

	s, err := store.Open(path)
	require.NoError(t, err)
	wt, oldToken, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)
	require.NoError(t, s.Close())

	viper.Reset()
	t.Setenv("DB_PATH", path)
	root := newRootCmd()
	root.SetArgs([]string{"token", "rotate", wt.ID, "--ttl", "2h"})
	var out bytes.Buffer
	root.SetOut(&out)
	require.NoError(t, root.Execute())
	require.Contains(t, out.String(), "token:")

	s, err = store.Open(path)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })

	oldValid, err := s.ValidateWriteToken(t.Context(), oldToken)
	require.NoError(t, err)
	require.False(t, oldValid)
}

func TestTokenRotateUnknownIDFails(t *testing.T) {
	dbPath(t)

	root := newRootCmd()
	root.SetArgs([]string{"token", "rotate", "nope", "--ttl", "1h"})
	root.SetOut(new(bytes.Buffer))
	root.SetErr(new(bytes.Buffer))

	require.Error(t, root.Execute())
}

func TestTokenRevokeUnknownIDFails(t *testing.T) {
	dbPath(t)

	root := newRootCmd()
	root.SetArgs([]string{"token", "revoke", "nope"})
	root.SetOut(new(bytes.Buffer))
	root.SetErr(new(bytes.Buffer))

	require.Error(t, root.Execute())
}

// The local token commands mint straight into the store, so they have to
// hold the same lifetime limit the HTTP API does (alrayyes/hush-hush#537).
func TestTokenIssueRejectsATTLAboveTheMaximum(t *testing.T) {
	path := dbPath(t)

	root := newRootCmd()
	root.SetArgs([]string{"token", "issue", "--description", "too long", "--ttl", "8761h"})
	root.SetOut(new(bytes.Buffer))
	root.SetErr(new(bytes.Buffer))

	err := root.Execute()
	require.Error(t, err)
	require.Contains(t, err.Error(), "8760h", "the message should name the limit")

	s, openErr := store.Open(path)
	require.NoError(t, openErr)
	t.Cleanup(func() { require.NoError(t, s.Close()) })
	tokens, listErr := s.ListWriteTokens(t.Context())
	require.NoError(t, listErr)
	require.Empty(t, tokens, "a rejected TTL must mint nothing")
}

func TestTokenIssueAcceptsATTLAtTheMaximum(t *testing.T) {
	dbPath(t)

	root := newRootCmd()
	root.SetArgs([]string{"token", "issue", "--description", "a year", "--ttl", "8760h"})
	root.SetOut(new(bytes.Buffer))
	require.NoError(t, root.Execute())
}

func TestTokenRotateRejectsATTLAboveTheMaximum(t *testing.T) {
	path := dbPath(t)

	s, err := store.Open(path)
	require.NoError(t, err)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)
	require.NoError(t, s.Close())

	viper.Reset()
	t.Setenv("DB_PATH", path)
	root := newRootCmd()
	root.SetArgs([]string{"token", "rotate", wt.ID, "--ttl", "8761h"})
	root.SetOut(new(bytes.Buffer))
	root.SetErr(new(bytes.Buffer))

	err = root.Execute()
	require.Error(t, err)
	require.Contains(t, err.Error(), "8760h")
}

func seedToken(t *testing.T) string {
	t.Helper()

	path := dbPath(t)
	s, err := store.Open(path)
	require.NoError(t, err)
	wt, _, err := s.CreateWriteToken(t.Context(), "a", time.Hour, "")
	require.NoError(t, err)
	require.NoError(t, s.Close())

	viper.Reset()
	t.Setenv("DB_PATH", path)

	return wt.ID
}

func runTokenCmd(t *testing.T, args ...string) (string, error) {
	t.Helper()

	root := newRootCmd()
	root.SetArgs(args)
	var out bytes.Buffer
	root.SetOut(&out)
	root.SetErr(new(bytes.Buffer))

	err := root.Execute()

	return out.String(), err
}

// alrayyes/hush-hush#1355: extend counts the TTL from now and prints the
// expiry the store actually saved.
func TestTokenExtendPrintsTheNewExpiry(t *testing.T) {
	id := seedToken(t)

	out, err := runTokenCmd(t, "token", "extend", id, "--ttl", "720h")
	require.NoError(t, err)
	require.Contains(t, out, "id:")

	want := time.Now().Add(720 * time.Hour)
	m := regexp.MustCompile(`expires_at: (\S+)`).FindStringSubmatch(out)
	require.Len(t, m, 2, out)
	got, perr := time.Parse(time.RFC3339, m[1])
	require.NoError(t, perr)
	require.WithinDuration(t, want, got, time.Minute)
}

func TestTokenExtendUnknownIDFails(t *testing.T) {
	seedToken(t)

	_, err := runTokenCmd(t, "token", "extend", "nope", "--ttl", "1h")
	require.ErrorIs(t, err, store.ErrTokenNotFound)
}

func TestTokenExtendPastTheLimitNamesTheLimit(t *testing.T) {
	id := seedToken(t)
	limit := time.Now().Add(8760 * time.Hour).UTC().Format("2006-01-02")

	// The secret was issued now, so 8760h is the limit; two days past it is refused.
	_, err := runTokenCmd(t, "token", "extend", id, "--ttl", "8808h")
	require.Error(t, err)
	require.Contains(t, err.Error(), limit)
}

func TestTokenExtendARevokedTokenFails(t *testing.T) {
	id := seedToken(t)
	_, err := runTokenCmd(t, "token", "revoke", id)
	require.NoError(t, err)

	_, err = runTokenCmd(t, "token", "extend", id, "--ttl", "2h")
	require.ErrorIs(t, err, store.ErrTokenNotExtendable)
}

func TestTokenExtendShorterThanTheCurrentExpiryExplainsWhy(t *testing.T) {
	id := seedToken(t) // lasts an hour

	_, err := runTokenCmd(t, "token", "extend", id, "--ttl", "10m")
	require.ErrorIs(t, err, store.ErrTokenNotExtendable)
	require.Contains(t, err.Error(), "--ttl isn't later than the current expiry")
}

func TestTokenHelpListsExtend(t *testing.T) {
	dbPath(t)

	out, err := runTokenCmd(t, "token", "--help")
	require.NoError(t, err)
	require.Contains(t, out, "extend")
}

// alrayyes/hush-hush#1350: purge removes a dead token and refuses a live one.
func TestTokenPurgeRemovesARevokedToken(t *testing.T) {
	id := seedToken(t)
	_, err := runTokenCmd(t, "token", "revoke", id)
	require.NoError(t, err)

	_, err = runTokenCmd(t, "token", "purge", id)
	require.NoError(t, err)

	out, err := runTokenCmd(t, "token", "list")
	require.NoError(t, err)
	require.NotContains(t, out, id)
}

func TestTokenPurgeAnActiveTokenFailsAndKeepsIt(t *testing.T) {
	id := seedToken(t)

	_, err := runTokenCmd(t, "token", "purge", id)
	require.ErrorIs(t, err, store.ErrTokenStillActive)

	out, err := runTokenCmd(t, "token", "list")
	require.NoError(t, err)
	require.Contains(t, out, id)
}

func TestTokenPurgeUnknownIDSaysNotFound(t *testing.T) {
	seedToken(t)

	_, err := runTokenCmd(t, "token", "purge", "nope")
	require.ErrorIs(t, err, store.ErrTokenNotFound)
}

func TestTokenHelpListsPurge(t *testing.T) {
	dbPath(t)

	out, err := runTokenCmd(t, "token", "--help")
	require.NoError(t, err)
	require.Contains(t, out, "purge")
}

// auditActions returns the actions the audit log holds for one token id, and
// the actor type of the last entry.
func auditActions(t *testing.T, path, id string) ([]string, string) {
	t.Helper()

	s, err := store.Open(path)
	require.NoError(t, err)

	defer func() { require.NoError(t, s.Close()) }()

	entries, err := s.QueryAuditLog(t.Context(), store.AuditLogFilter{ObjectID: id, Limit: 100})
	require.NoError(t, err)

	var actions []string

	actor := ""

	for _, e := range entries {
		actions = append(actions, string(e.Action))
		actor = e.ActorType
	}

	return actions, actor
}

func runToken(t *testing.T, path string, args ...string) string {
	t.Helper()

	viper.Reset()
	t.Setenv("DB_PATH", path)

	root := newRootCmd()
	root.SetArgs(append([]string{"token"}, args...))

	var out bytes.Buffer
	root.SetOut(&out)
	require.NoError(t, root.Execute())

	return out.String()
}

func TestTheTokenCommandsAreAudited(t *testing.T) {
	path := dbPath(t)

	out := runToken(t, path, "issue", "--description", "a")

	var id string

	for line := range strings.SplitSeq(out, "\n") {
		if rest, ok := strings.CutPrefix(line, "id:"); ok {
			id = strings.TrimSpace(rest)
		}
	}

	require.NotEmpty(t, id)

	runToken(t, path, "rotate", id)
	runToken(t, path, "revoke", id)

	actions, actor := auditActions(t, path, id)
	require.ElementsMatch(t, []string{"token_create", "token_rotate", "token_revoke"}, actions)
	require.Equal(t, "cli", actor)
}

func TestTokenExtendIsAudited(t *testing.T) {
	id := seedToken(t)

	_, err := runTokenCmd(t, "token", "extend", id, "--ttl", "720h")
	require.NoError(t, err)

	actions, actor := auditActions(t, os.Getenv("DB_PATH"), id)
	require.Equal(t, []string{"token_extend"}, actions)
	require.Equal(t, "cli", actor)
}

func TestTokenPurgeIsAudited(t *testing.T) {
	id := seedToken(t)

	_, err := runTokenCmd(t, "token", "revoke", id)
	require.NoError(t, err)

	_, err = runTokenCmd(t, "token", "purge", id)
	require.NoError(t, err)

	actions, actor := auditActions(t, os.Getenv("DB_PATH"), id)
	require.Contains(t, actions, "token_purge")
	require.Equal(t, "cli", actor)
}
