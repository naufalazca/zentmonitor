package poller

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"time"

	"zentmonitor/models"
)

type scriptConfig struct {
	Path         string            `json:"path"`
	Args         []string          `json:"args"`
	Env          map[string]string `json:"env"`
	CredentialID string            `json:"credential_id"`
}

type scriptOutput struct {
	Metrics []struct {
		Metric string         `json:"metric"`
		Value  float64        `json:"value"`
		Labels map[string]any `json:"labels"`
	} `json:"metrics"`
}

type scriptCollector struct {
	store Store
}

func (c scriptCollector) Collect(ctx context.Context, t models.Target) ([]models.Metric, error) {
	var cfg scriptConfig
	if err := json.Unmarshal(t.Config, &cfg); err != nil {
		return nil, fmt.Errorf("script config: %w", err)
	}
	if cfg.Path == "" {
		return nil, fmt.Errorf("script config: path required")
	}

	env, err := scriptEnv(ctx, c.store, cfg)
	if err != nil {
		return nil, err
	}

	cmd := exec.CommandContext(ctx, pythonBin(), append([]string{cfg.Path}, cfg.Args...)...)
	cmd.Env = os.Environ()
	for k, v := range env {
		cmd.Env = append(cmd.Env, k+"="+v)
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("script run: %w: %s", err, stderr.String())
	}

	var out scriptOutput
	if err := json.Unmarshal(stdout.Bytes(), &out); err != nil {
		return nil, fmt.Errorf("script output invalid JSON: %w", err)
	}

	now := time.Now()
	ms := make([]models.Metric, 0, len(out.Metrics))
	for _, m := range out.Metrics {
		ms = append(ms, models.Metric{Metric: m.Metric, Value: m.Value, Labels: m.Labels, TS: now})
	}
	return ms, nil
}

// scriptEnv builds the subprocess env. Credential vars are written last so they
// override any colliding keys in the static config.Env.
func scriptEnv(ctx context.Context, store Store, cfg scriptConfig) (map[string]string, error) {
	env := make(map[string]string, len(cfg.Env)+4)
	for k, v := range cfg.Env {
		env[k] = v
	}
	if cfg.CredentialID == "" {
		return env, nil
	}
	cred, err := store.GetOLTCredential(ctx, cfg.CredentialID)
	if err != nil {
		return nil, fmt.Errorf("credential %s tidak ditemukan: %w", cfg.CredentialID, err)
	}
	env["OLT_KIND"] = cred.Kind
	env["OLT_HOST"] = cred.Host
	env["OLT_PORT"] = strconv.Itoa(cred.Port)
	env["OLT_USER"] = cred.Username
	env["OLT_PASS"] = cred.Password
	return env, nil
}

// pythonBin honours PYTHON_BIN, otherwise picks an OS-appropriate default.
func pythonBin() string {
	if v := os.Getenv("PYTHON_BIN"); v != "" {
		return v
	}
	if runtime.GOOS == "windows" {
		return "python"
	}
	return "python3"
}
