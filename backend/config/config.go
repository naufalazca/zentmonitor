package config

import (
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	DatabaseURL    string
	HTTPAddr       string
	PollerWorkers  int
	MigrateOnStart bool
	WebDir         string
	// AppEnv is "production" or "" (dev). Production requires JWT_SECRET.
	AppEnv string
	// JWTSecret signs login tokens. When empty in dev a random secret is
	// generated at startup (tokens reset on restart); production refuses to
	// start without it.
	JWTSecret string
	// SeedSuperadminUsername/Password create the first superadmin on startup when
	// the users table is empty. Both empty skips seeding.
	SeedSuperadminUsername string
	SeedSuperadminPassword string
	// GeoIPDBPath is the local IPinfo Lite MMDB. Empty disables lookups.
	GeoIPDBPath string
	// GeoIPAutoUpdate downloads a fresh MMDB every GeoIPUpdateInterval hours
	// (needs IPInfoToken). Off when the token is missing.
	GeoIPAutoUpdate     bool
	GeoIPUpdateInterval int
	IPInfoToken         string
	// CompanyName / CompanyLogoPath are the reporting publisher identity shown
	// on RFO PDFs. They are deployment config, not per-customer records.
	CompanyName     string
	CompanyLogoPath string

	// ProblemRetentionDays caps how many days a resolved problem row is kept.
	// 0 (default) keeps every row forever: the problem log is the incident
	// audit trail, so deleting it has to be an explicit opt-in.
	ProblemRetentionDays int

	// NetflowListen is the UDP address the NetFlow/IPFIX listener binds, e.g.
	// ":2055". Empty disables the listener.
	NetflowListen string

	// NetflowLocalPrefixes are extra public CIDRs treated as the local side by
	// the flow collector (for upstream/transit routers), from NETFLOW_LOCAL_PREFIXES.
	NetflowLocalPrefixes []netip.Prefix

	// Topology auto-discovery scheduler settings.
	TopologyEnabled      bool
	TopologyScanInterval int // minutes
	TopologyWorkers      int
	TopologyStaleMisses  int
	TopologyPruneDays    int

	// R2 photo storage for incident action photos; all four set enables uploads.
	R2AccountID       string
	R2Bucket          string
	R2AccessKeyID     string
	R2SecretAccessKey string

	// Web Push (VAPID). All optional: unset keys disable notifications.
	// VAPIDPublicKey/VAPIDPrivateKey must be set together; VAPIDSubject is the
	// contact URI (https://... or mailto:...), defaulting to an https URL.
	VAPIDPublicKey  string
	VAPIDPrivateKey string
	VAPIDSubject    string
	// PushAllowedHosts is the allowlist of push-service endpoint hosts the
	// server may POST to. Supports exact hostnames and "*.suffix" wildcards.
	// Defaults to the major browser push services when unset.
	PushAllowedHosts []string

	// NotifyWebhookURL receives a JSON POST when a device goes down. Empty
	// disables the push. NotifyWebhookSecret rides along as the
	// X-Zentmonitor-Secret header so n8n can reject foreign callers.
	NotifyWebhookURL    string
	NotifyWebhookSecret string
}

func Load() (Config, error) {
	loadDotEnv(".env")
	c := Config{
		DatabaseURL:            buildDSN(),
		HTTPAddr:               env("HTTP_ADDR", ":8080"),
		PollerWorkers:          envInt("POLLER_WORKERS", 8),
		MigrateOnStart:         envBool("MIGRATE_ON_START", true),
		WebDir:                 env("WEB_DIR", ""),
		AppEnv:                 env("APP_ENV", ""),
		JWTSecret:              env("JWT_SECRET", ""),
		SeedSuperadminUsername: env("AUTH_USERNAME", "admin"),
		SeedSuperadminPassword: env("AUTH_PASSWORD", ""),
		GeoIPDBPath:            env("GEOIP_DB_PATH", ""),
		GeoIPAutoUpdate:        envBool("GEOIP_AUTO_UPDATE", true),
		GeoIPUpdateInterval:    envInt("GEOIP_UPDATE_INTERVAL", 24),
		IPInfoToken:            env("IPINFO_TOKEN", ""),
		CompanyName:            env("COMPANY_NAME", "PT. Mampang Daya Saba"),
		CompanyLogoPath:        env("COMPANY_LOGO", "/data/logo/company.png"),
		ProblemRetentionDays:   envInt("PROBLEM_RETENTION_DAYS", 0),
		NetflowListen:          env("NETFLOW_LISTEN", ":2055"),
		TopologyEnabled:        envBool("TOPOLOGY_ENABLED", true),
		TopologyScanInterval:   envInt("TOPOLOGY_SCAN_INTERVAL", 30),
		TopologyWorkers:        envInt("TOPOLOGY_WORKERS", 4),
		TopologyStaleMisses:    envInt("TOPOLOGY_STALE_MISSES", 3),
		TopologyPruneDays:      envInt("TOPOLOGY_PRUNE_DAYS", 7),
		R2AccountID:            env("R2_ACCOUNT_ID", ""),
		R2Bucket:               env("R2_BUCKET", ""),
		R2AccessKeyID:          env("R2_ACCESS_KEY_ID", ""),
		R2SecretAccessKey:      env("R2_SECRET_ACCESS_KEY", ""),
		VAPIDPublicKey:         env("VAPID_PUBLIC_KEY", ""),
		VAPIDPrivateKey:        env("VAPID_PRIVATE_KEY", ""),
		VAPIDSubject:           env("VAPID_SUBJECT", ""),
		NotifyWebhookURL:       env("NOTIFY_WEBHOOK_URL", ""),
		NotifyWebhookSecret:    env("NOTIFY_WEBHOOK_SECRET", ""),
	}
	c.PushAllowedHosts = ParsePushAllowedHosts(env("PUSH_ALLOWED_HOSTS", DefaultPushAllowedHosts))
	prefixes, err := parsePrefixes(env("NETFLOW_LOCAL_PREFIXES", ""))
	if err != nil {
		return c, err
	}
	c.NetflowLocalPrefixes = prefixes
	if c.PollerWorkers < 1 {
		return c, fmt.Errorf("POLLER_WORKERS must be >= 1")
	}
	if c.TopologyEnabled && c.TopologyScanInterval < 1 {
		return c, fmt.Errorf("TOPOLOGY_SCAN_INTERVAL must be >= 1")
	}
	if c.TopologyWorkers < 1 {
		return c, fmt.Errorf("TOPOLOGY_WORKERS must be >= 1")
	}
	if c.TopologyStaleMisses < 1 {
		return c, fmt.Errorf("TOPOLOGY_STALE_MISSES must be >= 1")
	}
	if c.TopologyPruneDays < 1 {
		return c, fmt.Errorf("TOPOLOGY_PRUNE_DAYS must be >= 1")
	}
	if c.IsProduction() && c.JWTSecret == "" {
		return c, fmt.Errorf("JWT_SECRET must be set when APP_ENV=production")
	}
	// A partial R2 config would fail only at first upload; reject it at startup.
	r2Set := 0
	for _, v := range []string{c.R2AccountID, c.R2Bucket, c.R2AccessKeyID, c.R2SecretAccessKey} {
		if v != "" {
			r2Set++
		}
	}
	if r2Set != 0 && r2Set != 4 {
		return c, fmt.Errorf("R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY must be set together")
	}
	// Partial VAPID config fails only at first push; reject it at startup.
	c.VAPIDPublicKey = strings.TrimSpace(c.VAPIDPublicKey)
	c.VAPIDPrivateKey = strings.TrimSpace(c.VAPIDPrivateKey)
	if (c.VAPIDPublicKey == "") != (c.VAPIDPrivateKey == "") {
		return c, fmt.Errorf("VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together")
	}
	if len(c.PushAllowedHosts) == 0 {
		return c, fmt.Errorf("PUSH_ALLOWED_HOSTS must contain at least one host")
	}
	// Device-down webhook: empty URL disables it; when set it must be a real
	// http(s) endpoint so a typo fails at boot, not on the first outage.
	c.NotifyWebhookURL = strings.TrimSpace(c.NotifyWebhookURL)
	c.NotifyWebhookSecret = strings.TrimSpace(c.NotifyWebhookSecret)
	if c.NotifyWebhookURL != "" {
		u, err := url.Parse(c.NotifyWebhookURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return c, fmt.Errorf("NOTIFY_WEBHOOK_URL must be a valid http(s) URL")
		}
	}
	return c, nil
}

const DefaultPushAllowedHosts = "fcm.googleapis.com,updates.push.services.mozilla.com,web.push.apple.com,*.notify.windows.com"

// ParsePushAllowedHosts parses a comma-separated hostname allowlist.
// Hostnames are lowercased; a leading "*." matches any subdomain.
func ParsePushAllowedHosts(csv string) []string {
	var out []string
	for _, h := range strings.Split(csv, ",") {
		h = strings.ToLower(strings.TrimSpace(h))
		if h != "" {
			out = append(out, h)
		}
	}
	return out
}

// IsProduction reports whether the server runs in a production environment.
func (c Config) IsProduction() bool {
	return strings.EqualFold(strings.TrimSpace(c.AppEnv), "production")
}

// buildDSN assembles a pgx DSN from simple, individual env vars so nobody has
// to hand-write (and mis-type) a full postgres:// URL.
func buildDSN() string {
	host := env("DATABASE_HOST", "127.0.0.1")
	port := env("DATABASE_PORT", "5432")
	user := env("DATABASE_USERNAME", "")
	pass := env("DATABASE_PASSWORD", "")
	name := env("DATABASE_NAME", "")

	sslmode := "disable"
	if envBool("DATABASE_SSL_MODE", false) {
		sslmode = "require"
	}

	u := &url.URL{
		Scheme: "postgres",
		Host:   net.JoinHostPort(host, port),
		Path:   "/" + name,
	}
	switch {
	case pass != "":
		u.User = url.UserPassword(user, pass)
	case user != "":
		u.User = url.User(user)
	}
	q := u.Query()
	q.Set("sslmode", sslmode)
	u.RawQuery = q.Encode()
	return u.String()
}

// loadDotEnv finds a .env in the working dir or any parent, then sets any keys
// not already present in the environment. Missing file is ignored. Dev only.
func loadDotEnv(name string) {
	path, ok := findUp(name)
	if !ok {
		return
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.Trim(strings.TrimSpace(v), `"'`)
		if _, exists := os.LookupEnv(k); !exists {
			_ = os.Setenv(k, v)
		}
	}
}

func findUp(name string) (string, bool) {
	dir, err := os.Getwd()
	if err != nil {
		return "", false
	}
	for {
		p := filepath.Join(dir, name)
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p, true
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", false
		}
		dir = parent
	}
}

func env(key, def string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func envBool(key string, def bool) bool {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		if b, err := strconv.ParseBool(v); err == nil {
			return b
		}
	}
	return def
}

// parsePrefixes parses a comma-separated CIDR list; empty entries are skipped.
func parsePrefixes(csv string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, f := range strings.Split(csv, ",") {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		p, err := netip.ParsePrefix(f)
		if err != nil {
			return nil, fmt.Errorf("NETFLOW_LOCAL_PREFIXES: %q: %w", f, err)
		}
		out = append(out, p.Masked())
	}
	return out, nil
}
