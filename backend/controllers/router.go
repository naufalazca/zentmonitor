package controllers

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"zentmonitor/services"
)

type Server struct {
	Targets   *services.TargetService
	Metrics   *services.MetricService
	Discovery *services.DiscoveryService
}

func NewRouter(s *Server) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)
	r.Use(corsDev)

	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Route("/api", func(r chi.Router) {
		r.Route("/targets", func(r chi.Router) {
			r.Get("/", s.listTargets)
			r.Post("/", s.createTarget)
			r.Route("/{id}", func(r chi.Router) {
				r.Get("/", s.getTarget)
				r.Put("/", s.updateTarget)
				r.Delete("/", s.deleteTarget)
			})
		})

		r.Route("/metrics", func(r chi.Router) {
			r.Get("/", s.queryMetrics)
			r.Get("/latest", s.latestMetrics)
			r.Get("/available", s.availableMetrics)
		})

		r.Post("/discover", s.discover)
	})

	return r
}

// corsDev allows the standalone frontend/test.html (file:// or another origin)
// to call the API during development. Tighten or drop for production.
func corsDev(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
