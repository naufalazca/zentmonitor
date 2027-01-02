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
	Targets     *services.TargetService
	Metrics     *services.MetricService
	Incidents   *services.IncidentService
	Discovery   *services.DiscoveryService
	Credentials *services.OLTCredentialService
	Vendors     *services.VendorService
	PageLayout  *services.PageLayoutService
	Auth        *services.AuthService
	Users       *services.UserService
	Problems    *services.ProblemService
	Push        *services.PushService
	Flows       *services.FlowService
	Settings    *services.SettingsService
	Topology    *services.TopologyService
	// Storage holds incident action photos; nil or unconfigured degrades to
	// photo endpoints returning a validation error instead of a panic.
	Storage *services.R2Storage

	DBHealth     func(context.Context) models.DBHealth
	PollerHealth func(time.Time) poller.PollerHealth
	HTTP         *httpMetrics
	// LoginThrottle is the per-IP failed-login ladder. NewRouter creates one
	// when nil so tests and callers do not have to wire it.
	LoginThrottle *loginThrottle

	// CompanyName and CompanyLogoPath are the report publisher identity. The
	// logo path is where a superadmin upload writes; the file is served only
	// through the authenticated /api/settings/logo route.
	CompanyName     string
	CompanyLogoPath string
	// Production disables dev-only permissive CORS (wildcard origin).
	Production bool
}

func NewRouter(s *Server, webDir string, hm *httpMetrics) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	// realIP replaces middleware.RealIP: headers are honoured only from a
	// trusted peer (nginx on loopback or a Cloudflare edge), so a remote client
	// cannot reset its login ban by rotating X-Forwarded-For.
	r.Use(realIP)
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)
	// Inside Recoverer: it records panics and 5xx before Recoverer turns them
	// into the usual 500 response.
	r.Use(problemRecorder(s.Problems))
	if !s.Production {
		r.Use(corsDev)
	}
	if hm == nil {
		hm = NewHTTPMetrics()
	}
	if s.LoginThrottle == nil {
		s.LoginThrottle = newLoginThrottle()
	}
	// Placed before jwtAuth so rejected 401s are counted too.
	r.Use(hm.middleware)

	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Group(func(r chi.Router) {
		r.Route("/api", func(r chi.Router) {
			// Login is public; it issues the bearer token every other route needs.
			r.Post("/login", s.login)
			// The publisher logo is not customer data and the login page has no
			// token yet, so it is served unauthenticated.
			r.Get("/settings/logo", s.getCompanyLogo)

			r.Group(func(r chi.Router) {
				r.Use(jwtAuth(s.Auth))

				r.Route("/targets", func(r chi.Router) {
					r.Get("/", s.listTargets)
					r.With(RequireRole(models.RoleSuperadmin, models.RoleManager)).Post("/", s.createTarget)
					r.Route("/{id}", func(r chi.Router) {
						r.Get("/", s.getTarget)
						r.With(RequireRole(models.RoleSuperadmin, models.RoleManager)).Put("/", s.updateTarget)
						r.With(RequireRole(models.RoleSuperadmin)).Delete("/", s.deleteTarget)
					})
				})

				r.Route("/olt-credentials", func(r chi.Router) {
					r.Use(RequireRole(models.RoleSuperadmin, models.RoleManager))
					r.Get("/", s.listOLTCredentials)
					r.Post("/", s.createOLTCredential)
					r.Route("/{id}", func(r chi.Router) {
						r.Get("/", s.getOLTCredential)
						r.Put("/", s.updateOLTCredential)
						r.With(RequireRole(models.RoleSuperadmin)).Delete("/", s.deleteOLTCredential)
					})
				})

				r.Route("/vendors", func(r chi.Router) {
					r.Use(RequireRole(models.RoleSuperadmin, models.RoleManager))
					r.Get("/", s.listVendors)
					r.Post("/", s.createVendor)
					r.Route("/{id}", func(r chi.Router) {
						r.Put("/", s.updateVendor)
						r.With(RequireRole(models.RoleSuperadmin)).Delete("/", s.deleteVendor)
					})
				})

				r.Route("/metrics", func(r chi.Router) {
					r.Get("/", s.queryMetrics)
					r.Get("/latest", s.latestMetrics)
					r.Get("/available", s.availableMetrics)
					r.Get("/availability", s.availabilityMetrics)
					// Traffic usage report. Any authenticated role may read the
					// sensor page, so the export is open to them too; corporate
					// scoping is enforced inside the handler.
					r.Get("/traffic.pdf", s.trafficPDF)
				})

				// NetFlow usage per AS. Any authenticated role may read; client
				// corporate scope is enforced by joining the exporter's target.
				r.Route("/flows", func(r chi.Router) {
					r.Get("/as", s.flowASUsage)
					r.Get("/as/ips", s.flowASIPUsage)
					r.Get("/targets", s.flowTargets)
				})

				// Incidents (including RFO reports) are manager/superadmin only.
				r.Route("/incidents", func(r chi.Router) {
					r.Use(RequireRole(models.RoleSuperadmin, models.RoleManager))
					r.Get("/", s.listIncidents)
					r.Get("/{id}/pdf", s.incidentPDF)
					r.Post("/", s.createIncident)
					r.Put("/{id}", s.updateIncident)
					r.Get("/{id}/actions", s.listIncidentActions)
					r.Post("/{id}/actions", s.createIncidentAction)
					r.Delete("/{id}/actions/{actionId}", s.deleteIncidentAction)
					r.Post("/{id}/actions/{actionId}/photo", s.uploadActionPhoto)
					r.Get("/{id}/actions/{actionId}/photo", s.downloadActionPhoto)
				})

				// SLA report: derived from the same downtime segments as
				// availability plus the SoF policy. Same audience as incidents.
				r.With(RequireRole(models.RoleSuperadmin, models.RoleManager)).Get("/sla", s.slaReport)

				// Problem-only log: poller failures and app 5xx/panics, split by
				// source. Operational detail, so client role is excluded.
				r.Route("/problems", func(r chi.Router) {
					r.Use(RequireRole(models.RoleSuperadmin, models.RoleManager))
					r.Get("/", s.listProblems)
				})

				// Web Push subscriptions for device-down notifications, same
				// manager/superadmin audience as the problem log.
				r.Route("/push", func(r chi.Router) {
					r.Use(RequireRole(models.RoleSuperadmin, models.RoleManager))
					r.Get("/key", s.pushKey)
					r.Post("/subscriptions", s.subscribePush)
					r.Delete("/subscriptions", s.unsubscribePush)
					r.Post("/test", s.testPush)
				})

				r.Route("/settings", func(r chi.Router) {
					r.Get("/company", s.getCompanySettings)
					r.With(RequireRole(models.RoleSuperadmin)).Post("/logo", s.uploadCompanyLogo)
					r.Get("/sla", s.getSLASettings)
					r.With(RequireRole(models.RoleSuperadmin)).Put("/sla", s.updateSLASettings)
				})

				r.Route("/page-layouts/{page}", func(r chi.Router) {
					r.Get("/", s.getPageLayout)
					r.With(RequireRole(models.RoleSuperadmin)).Put("/", s.savePageLayout)
				})

				// Auto-detected network topology: operational detail limited to
				// superadmin and manager.
				r.Route("/topology", func(r chi.Router) {
					r.Use(RequireRole(models.RoleSuperadmin, models.RoleManager))
					r.Get("/", s.getTopology)
					r.Post("/scan", s.scanTopology)
					r.Get("/scan/status", s.topologyScanStatus)
					r.Get("/targets/{id}/neighbors", s.targetNeighbors)
					r.Put("/layout", s.saveTopologyLayout)
					r.Delete("/layout", s.resetTopologyLayout)
				})

				r.With(RequireRole(models.RoleSuperadmin, models.RoleManager)).Post("/discover", s.discover)
				// Monitoring exposes server/db/poller internals, so it is
				// superadmin-only.
				r.With(RequireRole(models.RoleSuperadmin)).Get("/monitoring", s.monitoring)

				r.Route("/users", func(r chi.Router) {
					r.Use(RequireRole(models.RoleSuperadmin))
					r.Get("/", s.listUsers)
					r.Post("/", s.createUser)
					r.Delete("/{id}", s.deleteUser)
				})

				r.Route("/corporates", func(r chi.Router) {
					// Managers may read corporates to assign a device; only
					// superadmin can create or delete them.
					r.With(RequireRole(models.RoleSuperadmin, models.RoleManager)).Get("/", s.listCorporates)
					r.With(RequireRole(models.RoleSuperadmin)).Post("/", s.createCorporate)
					r.With(RequireRole(models.RoleSuperadmin)).Put("/{id}", s.updateCorporate)
					r.With(RequireRole(models.RoleSuperadmin)).Delete("/{id}", s.deleteCorporate)
				})
			})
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
		// Without this the browser hides Content-Disposition from JS on a
		// cross-origin response, so every download fell back to its placeholder
		// filename instead of the one the server chose.
		w.Header().Set("Access-Control-Expose-Headers", "Content-Disposition, X-Effective-Bucket-Seconds")
		if r.Method == http.MethodOptions {
			// Preflight needs the same exposed-header list or the real response's
			// headers stay filtered.
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
