package config

import (
	"fmt"
	"net"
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
	}
	if c.PollerWorkers < 1 {
		return c, fmt.Errorf("POLLER_WORKERS must be >= 1")
	}
	if c.IsProduction() && c.JWTSecret == "" {
		return c, fmt.Errorf("JWT_SECRET must be set when APP_ENV=production")
	}
	return c, nil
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
