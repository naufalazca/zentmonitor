package controllers

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestStaticFallback(t *testing.T) {
	dir := t.TempDir()
	must := func(p, body string) {
		if err := os.WriteFile(filepath.Join(dir, p), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	must("index.html", "root")
	must("devices.html", "devices")
	must("favicon.ico", "ico")
	if err := os.MkdirAll(filepath.Join(dir, "_next", "static"), 0o755); err != nil {
		t.Fatal(err)
	}
	must(filepath.Join("_next", "static", "a.js"), "js")

	h := staticFallback(dir)
	cases := []struct {
		method, path string
		code         int
		body         string
	}{
		{http.MethodGet, "/", 200, "root"},
		{http.MethodHead, "/", 200, ""},
		{http.MethodGet, "/devices", 200, "devices"},
		{http.MethodGet, "/devices/", 200, "devices"},
		{http.MethodGet, "/dashboard", 200, "root"},
		{http.MethodGet, "/_next/static/a.js", 200, "js"},
		{http.MethodGet, "/api/nope", 404, ""},
		{http.MethodGet, "/healthz/x", 404, ""},
		{http.MethodPost, "/devices", 405, ""},
	}
	for _, c := range cases {
		req := httptest.NewRequest(c.method, c.path, nil)
		rec := httptest.NewRecorder()
		h(rec, req)
		if rec.Code != c.code {
			t.Errorf("%s %s: code=%d want %d", c.method, c.path, rec.Code, c.code)
		}
		if c.body != "" && rec.Body.String() != c.body {
			t.Errorf("%s %s: body=%q want %q", c.method, c.path, rec.Body.String(), c.body)
		}
	}
}

// The HTML shell must revalidate and hashed assets must not, otherwise a
// browser keeps an old page that references a stale chunk set and a deploy
// looks like it never happened.
func TestStaticCacheHeaders(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "monitoring.html"), []byte("shell"), 0o644)
	os.MkdirAll(filepath.Join(dir, "_next", "static"), 0o755)
	os.WriteFile(filepath.Join(dir, "_next", "static", "a.js"), []byte("js"), 0o644)

	h := staticFallback(dir)
	get := func(path string) http.Header {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodGet, path, nil))
		return rec.Header()
	}
	if got := get("/monitoring").Get("Cache-Control"); got != "no-cache" {
		t.Errorf("html shell Cache-Control=%q want no-cache", got)
	}
	if got := get("/_next/static/a.js").Get("Cache-Control"); got == "no-cache" || got == "" {
		t.Errorf("hashed asset Cache-Control=%q want immutable", got)
	}
}
