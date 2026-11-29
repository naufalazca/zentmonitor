package poller

import (
	"context"
	"encoding/json"
	"testing"

	"zentmonitor/models"
)

type fakeStore struct {
	creds map[string]models.OLTCredential
}

func (f fakeStore) ListTargets(context.Context) ([]models.Target, error) { return nil, nil }
func (f fakeStore) InsertMetrics(context.Context, []models.Metric) error { return nil }
func (f fakeStore) GetOLTCredential(_ context.Context, id string) (models.OLTCredential, error) {
	c, ok := f.creds[id]
	if !ok {
		return models.OLTCredential{}, models.ErrNotFound
	}
	return c, nil
}

func cfg(t *testing.T, raw string) scriptConfig {
	t.Helper()
	var c scriptConfig
	if err := json.Unmarshal([]byte(raw), &c); err != nil {
		t.Fatal(err)
	}
	return c
}

func TestScriptEnvInjectsCredential(t *testing.T) {
	store := fakeStore{creds: map[string]models.OLTCredential{
		"c1": {Kind: "cdata", Host: "10.0.0.5", Port: 1005, Username: "admin", Password: "s3cret"},
	}}
	env, err := scriptEnv(context.Background(), store, cfg(t,
		`{"path":"x.py","env":{"OLT_HOST":"stale","FOO":"bar"},"credential_id":"c1"}`))
	if err != nil {
		t.Fatal(err)
	}
	if env["OLT_KIND"] != "cdata" || env["OLT_HOST"] != "10.0.0.5" || env["OLT_PORT"] != "1005" ||
		env["OLT_USER"] != "admin" || env["OLT_PASS"] != "s3cret" {
		t.Fatalf("credential did not win over config.env: %v", env)
	}
	if env["FOO"] != "bar" {
		t.Fatalf("static env dropped: %v", env)
	}
}

func TestScriptEnvGeneric(t *testing.T) {
	env, err := scriptEnv(context.Background(), fakeStore{}, cfg(t,
		`{"path":"x.py","env":{"A":"1"}}`))
	if err != nil {
		t.Fatal(err)
	}
	if env["A"] != "1" || len(env) != 1 {
		t.Fatalf("generic script env mismatch: %v", env)
	}
}

func TestScriptEnvMissingCredential(t *testing.T) {
	_, err := scriptEnv(context.Background(), fakeStore{}, cfg(t,
		`{"path":"x.py","credential_id":"missing"}`))
	if err == nil {
		t.Fatal("expected error for missing credential")
	}
}
