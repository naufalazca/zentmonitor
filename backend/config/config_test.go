package config

import (
	"strings"
	"testing"
)

func TestVAPIDKeyPairValidation(t *testing.T) {
	clear := func() {
		t.Setenv("VAPID_PUBLIC_KEY", "")
		t.Setenv("VAPID_PRIVATE_KEY", "")
		t.Setenv("VAPID_SUBJECT", "")
		t.Setenv("JWT_SECRET", "")
		t.Setenv("APP_ENV", "")
	}

	clear()
	if _, err := Load(); err != nil {
		t.Fatalf("unset VAPID should be allowed: %v", err)
	}

	clear()
	t.Setenv("VAPID_PUBLIC_KEY", "pub")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "VAPID") {
		t.Fatalf("partial VAPID should fail, got err=%v", err)
	}

	clear()
	t.Setenv("VAPID_PUBLIC_KEY", "  pub  ")
	t.Setenv("VAPID_PRIVATE_KEY", " priv ")
	cfg, err := Load()
	if err != nil {
		t.Fatalf("both VAPID keys should load: %v", err)
	}
	if cfg.VAPIDPublicKey != "pub" || cfg.VAPIDPrivateKey != "priv" {
		t.Fatalf("VAPID keys not trimmed: %q %q", cfg.VAPIDPublicKey, cfg.VAPIDPrivateKey)
	}
}
