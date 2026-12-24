package services

import (
	"encoding/base64"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestEndpointAllowlist(t *testing.T) {
	s := NewPushService(nil, "pub", "priv", "", []string{"fcm.googleapis.com", "*.notify.windows.com"})
	cases := []struct {
		endpoint string
		want     bool
	}{
		{"https://fcm.googleapis.com/fcm/send/abc", true},
		{"https://wns2-abc.notify.windows.com/w/?token=1", true},
		{"http://fcm.googleapis.com/fcm/send/abc", false},
		{"https://attacker.example/push", false},
		{"https://10.0.0.5:8443/internal", false},
		{"https://fcm.googleapis.com.evil.example/x", false},
		{"https://notify.windows.com/x", false},
		{"https://user@fcm.googleapis.com/x", false},
		{"", false},
	}
	for _, tc := range cases {
		if got := s.endpointAllowed(tc.endpoint); got != tc.want {
			t.Errorf("endpointAllowed(%q) = %v, want %v", tc.endpoint, got, tc.want)
		}
	}
}

func TestSubscriptionKeyValidation(t *testing.T) {
	validP := make([]byte, 65)
	validP[0] = 0x04
	p := base64.RawURLEncoding.EncodeToString(validP)
	auth := base64.RawURLEncoding.EncodeToString(make([]byte, 16))
	if !validP256dh(p) {
		t.Fatal("valid P-256 point rejected")
	}
	if !validAuthSecret(auth) {
		t.Fatal("valid auth secret rejected")
	}
	if validP256dh(base64.RawURLEncoding.EncodeToString([]byte("short"))) {
		t.Fatal("short p256dh accepted")
	}
	if validP256dh(base64.RawURLEncoding.EncodeToString(make([]byte, 65))) {
		t.Fatal("uncompressed point prefix not enforced")
	}
	if validAuthSecret(base64.RawURLEncoding.EncodeToString(make([]byte, 32))) {
		t.Fatal("wrong auth length accepted")
	}
	if validAuthSecret("not base64 !!") {
		t.Fatal("garbage auth accepted")
	}
}

func TestPushErrorDetailHidesEndpoint(t *testing.T) {
	endpoint := "https://fcm.googleapis.com/fcm/send/secret-token"
	err := &url.Error{Op: "Post", URL: endpoint, Err: errors.New("connection refused")}
	got := pushErrorDetail(err, endpoint)
	if strings.Contains(got, "secret-token") || strings.Contains(got, endpoint) {
		t.Fatalf("endpoint leaked in detail: %q", got)
	}
	plain := pushErrorDetail(errors.New("boom "+endpoint), endpoint)
	if strings.Contains(plain, "secret-token") {
		t.Fatalf("endpoint leaked in plain error: %q", plain)
	}
}

func TestPushTestRateLimit(t *testing.T) {
	s := NewPushService(nil, "pub", "priv", "", nil)
	s.testCooldown = time.Minute
	if !s.allowTest("u1") {
		t.Fatal("first test push should be allowed")
	}
	if s.allowTest("u1") {
		t.Fatal("second test push inside cooldown should be blocked")
	}
	if !s.allowTest("u2") {
		t.Fatal("different user should not be blocked")
	}
}

func TestClientRejectsRedirects(t *testing.T) {
	s := NewPushService(nil, "pub", "priv", "", nil)
	err := s.client.CheckRedirect(nil, nil)
	if !errors.Is(err, http.ErrUseLastResponse) {
		t.Fatalf("redirects must be rejected, got %v", err)
	}
}
