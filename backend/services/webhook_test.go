package services

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"zentmonitor/models"
)

// The whitelist is the security contract: only these keys may ever be sent.
func TestWebhookPayloadKeys(t *testing.T) {
	body, err := json.Marshal(webhookPayload{
		Event: "down", Device: "RENO-KALBAR", Vendor: "INDOSAT",
		CID: "DETH NASOL PTS-ETR 261680", Kind: "unreachable",
		At: "2026-12-24T21:40:00+07:00",
	})
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	want := []string{"event", "device", "vendor", "cid", "kind", "at"}
	if len(got) != len(want) {
		t.Fatalf("payload has %d keys, want %d: %v", len(got), len(want), got)
	}
	for _, k := range want {
		if _, ok := got[k]; !ok {
			t.Errorf("missing key %q", k)
		}
	}
}

func TestWebhookDisabledAndKindFilter(t *testing.T) {
	// Empty URL: NotifyProblem must no-op without touching the nil DB.
	w := NewWebhookNotifier(nil, "", "")
	if w.Enabled() {
		t.Fatal("empty URL must disable the notifier")
	}
	in := models.ProblemInput{Source: "poller", Kind: "unreachable"}
	w.NotifyProblem(context.Background(), in, "RENO-KALBAR", true)

	// Our own failures are not device-down events.
	for _, kind := range []string{"store_failed", "no_collector", "enrich_failed", "poll_failed"} {
		if downKinds[kind] {
			t.Errorf("kind %q must not be sent", kind)
		}
	}
	for _, kind := range []string{"unreachable", "icmp_failed"} {
		if !downKinds[kind] {
			t.Errorf("kind %q must be sent", kind)
		}
	}
}

func TestWebhookPostSendsSecretHeader(t *testing.T) {
	var gotSecret, gotCT string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotSecret = r.Header.Get("X-Zentmonitor-Secret")
		gotCT = r.Header.Get("Content-Type")
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	w := NewWebhookNotifier(nil, srv.URL, "s3cret")
	if _, err := w.post(context.Background(), []byte(`{"event":"down"}`)); err != nil {
		t.Fatal(err)
	}
	if gotSecret != "s3cret" || gotCT != "application/json" {
		t.Fatalf("headers wrong: secret=%q ct=%q", gotSecret, gotCT)
	}
}
