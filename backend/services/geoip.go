package services

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/oschwald/maxminddb-golang"

	"zentmonitor/models"
)

// geoIPDownloadURL is IPinfo's free "Lite" database (country + ASN, no city).
const geoIPDownloadURL = "https://ipinfo.io/data/free/country_asn.mmdb?token="

// geoRecord mirrors the fields IPinfo Lite stores in its MMDB. The tag names
// are the MMDB keys, not the JSON API keys; country-level only. IPinfo names
// the 2-letter code "country" and the full name "country_name"; there is no
// "country_code" key.
type geoRecord struct {
	ASN         string `maxminddb:"asn"`
	ASName      string `maxminddb:"as_name"`
	ASDomain    string `maxminddb:"as_domain"`
	CountryCode string `maxminddb:"country"`
	Country     string `maxminddb:"country_name"`
}

// GeoIP answers ASN/country queries from a locally cached IPinfo Lite MMDB and
// keeps that file fresh. A missing or broken database is never fatal: lookups
// simply return "not found", so target CRUD keeps working.
type GeoIP struct {
	mu    sync.RWMutex
	db    *maxminddb.Reader
	path  string
	token string
}

// NewGeoIP opens path when it exists. With no path or an unreadable file the
// service stays in a not-ready state instead of failing startup.
func NewGeoIP(path, token string) *GeoIP {
	g := &GeoIP{path: path, token: token}
	if path == "" {
		return g
	}
	db, err := maxminddb.Open(path)
	if err != nil {
		slog.Warn("geoip: database not loaded; lookups disabled", "path", path, "err", err)
		return g
	}
	g.db = db
	return g
}

// Ready reports whether a usable MMDB is loaded.
func (g *GeoIP) Ready() bool {
	g.mu.RLock()
	defer g.mu.RUnlock()
	return g.db != nil
}

// Lookup resolves ip. A hostname or an unparseable value returns nil — targets
// may legitimately be hostnames, and only literal IPs can be geolocated.
func (g *GeoIP) Lookup(ip string) *models.GeoFields {
	parsed := net.ParseIP(ip)
	if parsed == nil {
		return nil
	}
	g.mu.RLock()
	db := g.db
	g.mu.RUnlock()
	if db == nil {
		return nil
	}
	var rec geoRecord
	if err := db.Lookup(parsed, &rec); err != nil || (rec.ASN == "" && rec.CountryCode == "") {
		return nil
	}
	return &models.GeoFields{
		IPASN:       strPtr(rec.ASN),
		ASName:      strPtr(rec.ASName),
		ASDomain:    strPtr(rec.ASDomain),
		CountryCode: strPtr(rec.CountryCode),
		Country:     strPtr(rec.Country),
	}
}

// StartAutoUpdate downloads a fresh MMDB every interval until ctx is done. It
// is a no-op without a token or path, since there is nothing to authenticate or
// write to. An initial download runs immediately so a fresh volume gets a
// database without waiting a whole interval. Errors keep the previous reader;
// the next tick retries.
func (g *GeoIP) StartAutoUpdate(ctx context.Context, interval time.Duration) {
	if g.token == "" || g.path == "" {
		return
	}
	if interval <= 0 {
		interval = 24 * time.Hour
	}
	if err := g.refresh(ctx); err != nil {
		slog.Warn("geoip: initial update failed; will retry", "err", err)
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := g.refresh(ctx); err != nil {
				slog.Warn("geoip: update failed; keeping current database", "err", err)
			}
		}
	}
}

// refresh downloads the MMDB to a temp file, verifies it opens, then swaps it
// into place and reloads the reader. The old reader stays live until the new
// one is proven good, so a partial download never disables lookups.
func (g *GeoIP) refresh(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, geoIPDownloadURL+g.token, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download mmdb: status %d", resp.StatusCode)
	}

	tmp, err := os.CreateTemp(filepath.Dir(g.path), ".geoip-*.mmdb")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := io.Copy(tmp, resp.Body); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}

	newDB, err := maxminddb.Open(tmpName)
	if err != nil {
		return fmt.Errorf("open downloaded mmdb: %w", err)
	}
	if err := os.Rename(tmpName, g.path); err != nil {
		newDB.Close()
		return fmt.Errorf("swap mmdb: %w", err)
	}

	g.mu.Lock()
	old := g.db
	g.db = newDB
	g.mu.Unlock()
	if old != nil {
		old.Close()
	}
	slog.Info("geoip: database updated", "path", g.path)
	return nil
}

// Close releases the reader. Safe to call when nothing was ever loaded.
func (g *GeoIP) Close() error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.db == nil {
		return nil
	}
	err := g.db.Close()
	g.db = nil
	return err
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
