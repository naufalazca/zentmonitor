package services

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"zentmonitor/models"
)

// webhookDownKinds are the poller problem kinds that mean the device itself is
// not answering. Our own failures (store_failed) and config mistakes
// (no_collector) stay out: they are not the vendor's problem.
var webhookDownKinds = map[string]bool{
	"unreachable":   true,
	"icmp_failed":   true,
	"poll_failed":   true,
	"enrich_failed": true,
}

// webhookPayload is the whole contract with n8n, by design: device name,
// vendor and CID only. Nothing here may ever carry credentials, SNMP
// community, host addresses or target config.
type webhookPayload struct {
	Event  string `json:"event"`
	Device string `json:"device"`
	Vendor string `json:"vendor"`
	CID    string `json:"cid"`
	Kind   string `json:"kind"`
	At     string `json:"at"`
}

// WebhookNotifier POSTs a device-down event to an external workflow (n8n).
// Empty URL disables it: every method no-ops, so deployments without the
// webhook behave exactly as before.
type WebhookNotifier struct {
	db     *models.DB
	url    string
	secret string
	client *http.Client
}

func NewWebhookNotifier(db *models.DB, rawURL, secret string) *WebhookNotifier {
	return &WebhookNotifier{
		db:     db,
		url:    strings.TrimSpace(rawURL),
		secret: strings.TrimSpace(secret),
		client: &http.Client{Timeout: 5 * time.Second},
	}
}

func (w *WebhookNotifier) Enabled() bool { return w != nil && w.url != "" }

// NotifyProblem fires on a newly opened device-down problem. Fire-and-forget:
// own goroutine with a fresh context, so a dead n8n never blocks the poller.
// created=false (repeat occurrence) is ignored, which is what keeps one
// outage to one message.
func (w *WebhookNotifier) NotifyProblem(ctx context.Context, in models.ProblemInput, targetName string, created bool) {
	if !w.Enabled() || !created || in.Source != "poller" || in.TargetID == nil || !webhookDownKinds[in.Kind] {
		return
	}
	go w.send(context.WithoutCancel(ctx), in, targetName)
}

func (w *WebhookNotifier) send(ctx context.Context, in models.ProblemInput, targetName string) {
	p := webhookPayload{
		Event:  "down",
		Device: targetName,
		Kind:   in.Kind,
		At:     time.Now().Format(time.RFC3339),
	}
	lctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	device, vendor, cid, err := w.db.TargetNotifyInfo(lctx, *in.TargetID)
	cancel()
	if err != nil {
		slog.Warn("webhook: target lookup failed", "target", in.TargetID, "err", err)
	} else {
		p.Device, p.Vendor, p.CID = device, vendor, cid
	}

	body, err := json.Marshal(p)
	if err != nil {
		slog.Warn("webhook: marshal failed", "err", err)
		return
	}
	// 3 attempts: n8n is normally up, so retries only cover a restart window.
	// No queue: a lost event is still visible in the problem log.
	for attempt := 1; attempt <= 3; attempt++ {
		status, err := w.post(ctx, body)
		if err == nil {
			return
		}
		slog.Warn("webhook: post failed", "attempt", attempt, "status", status, "err", err)
		if attempt < 3 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Duration(attempt) * 2 * time.Second):
			}
		}
	}
}

func (w *WebhookNotifier) post(ctx context.Context, body []byte) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.url, bytes.NewReader(body))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	if w.secret != "" {
		req.Header.Set("X-Zentmonitor-Secret", w.secret)
	}
	resp, err := w.client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return resp.StatusCode, fmt.Errorf("non-2xx response")
	}
	return resp.StatusCode, nil
}
