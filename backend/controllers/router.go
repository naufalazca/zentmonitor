package controllers

import (
	"context"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"zentmonitor/models"
	"zentmonitor/poller"
	"zentmonitor/services"
)

type Server struct {
	Targets      *services.TargetService
	Metrics      *services.MetricService
	Discovery    *services.DiscoveryService
	Credentials  *services.OLTCredentialService
	PageLayout   *services.PageLayoutService
	AuthUsername string
	AuthPassword string

	DBHealth     func(context.Context) models.DBHealth
	PollerHealth func(time.Time) poller.PollerHealth
	HTTP         *httpMetrics
}

func NewRouter(s *Server, webDir string, hm *httpMetrics) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)
	r.Use(corsDev)
	if hm == nil {
		hm = NewHTTPMetrics()
	}
	// Placed before basicAuth so rejected 401s are counted too.
	r.Use(hm.middleware)

	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Group(func(r chi.Router) {
		if s.AuthUsername != "" && s.AuthPassword != "" {
			r.Use(func(next http.Handler) http.Handler {
				return basicAuth(next, s.AuthUsername, s.AuthPassword)
			})
		}

		r.Route("/api", func(r chi.Router) {
			// Reached only after basicAuth, so a 200 here means the sent
			// credentials are valid; the frontend uses it to gate navigation.
			r.Post("/login", func(w http.ResponseWriter, r *http.Request) {
				writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			})

			r.Route("/targets", func(r chi.Router) {
				r.Get("/", s.listTargets)
				r.Post("/", s.createTarget)
				r.Route("/{id}", func(r chi.Router) {
					r.Get("/", s.getTarget)
					r.Put("/", s.updateTarget)
					r.Delete("/", s.deleteTarget)
				})
			})

			r.Route("/olt-credentials", func(r chi.Router) {
				r.Get("/", s.listOLTCredentials)
				r.Post("/", s.createOLTCredential)
				r.Route("/{id}", func(r chi.Router) {
					r.Get("/", s.getOLTCredential)
					r.Put("/", s.updateOLTCredential)
					r.Delete("/", s.deleteOLTCredential)
				})
			})

			r.Route("/metrics", func(r chi.Router) {
				r.Get("/", s.queryMetrics)
				r.Get("/latest", s.latestMetrics)
				r.Get("/available", s.availableMetrics)
			})

			r.Route("/page-layouts/{page}", func(r chi.Router) {
				r.Get("/", s.getPageLayout)
				r.Put("/", s.savePageLayout)
			})

			r.Post("/discover", s.discover)
			r.Get("/monitoring", s.monitoring)
		})
	})

	if webDir != "" {
		r.NotFound(staticFallback(webDir))
	}

	return r
}

// staticFallback serves the exported Next.js UI and keeps unknown /api and
// /healthz paths as JSON 404s instead of returning the SPA shell.
func staticFallback(webDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if isAPIPath(r.URL.Path) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		clean := path.Clean("/" + r.URL.Path)
		if strings.Contains(clean, "..") {
			http.NotFound(w, r)
			return
		}
		rel := filepath.FromSlash(strings.TrimPrefix(clean, "/"))
		target := filepath.Join(webDir, rel)
		if inside, err := filepath.Rel(webDir, target); err != nil || strings.HasPrefix(inside, "..") {
			http.NotFound(w, r)
			return
		}

		candidates := []string{target}
		if clean != "/" {
			candidates = append(candidates,
				target+".html",
				filepath.Join(target, "index.html"),
			)
		}
		candidates = append(candidates, filepath.Join(webDir, "index.html"))

		for _, candidate := range candidates {
			if st, err := os.Stat(candidate); err == nil && st.Mode().IsRegular() {
				// Hashed build assets can be cached forever; the HTML shell must
				// revalidate or a browser keeps serving an old page that points at
				// a previous chunk set and the new UI never appears.
				if strings.HasPrefix(clean, "/_next/static/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				} else {
					w.Header().Set("Cache-Control", "no-cache")
				}
				w.Header().Set("X-Content-Type-Options", "nosniff")
				http.ServeFile(w, r, candidate)
				return
			}
		}
		http.NotFound(w, r)
	}
}

func isAPIPath(p string) bool {
	return p == "/api" || strings.HasPrefix(p, "/api/") ||
		p == "/healthz" || strings.HasPrefix(p, "/healthz/")
}

// corsDev allows the standalone frontend/test.html (file:// or another origin)
// to call the API during development. Tighten or drop for production.
func corsDev(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
