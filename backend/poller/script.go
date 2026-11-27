package poller

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"time"

	"zentmonitor/models"
)

type scriptConfig struct {
	Path string            `json:"path"`
	Args []string          `json:"args"`
	Env  map[string]string `json:"env"`
}

type scriptOutput struct {
	Metrics []struct {
		Metric string         `json:"metric"`
		Value  float64        `json:"value"`
		Labels map[string]any `json:"labels"`
	} `json:"metrics"`
}

type scriptCollector struct{}

func (scriptCollector) Collect(ctx context.Context, t models.Target) ([]models.Metric, error) {
	var cfg scriptConfig
	if err := json.Unmarshal(t.Config, &cfg); err != nil {
		return nil, fmt.Errorf("script config: %w", err)
	}
	if cfg.Path == "" {
		return nil, fmt.Errorf("script config: path required")
	}

	cmd := exec.CommandContext(ctx, pythonBin(), append([]string{cfg.Path}, cfg.Args...)...)
	cmd.Env = os.Environ()
	for k, v := range cfg.Env {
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
