package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"zentmonitor/config"
	"zentmonitor/controllers"
	"zentmonitor/models"
	"zentmonitor/poller"
	"zentmonitor/services"
)

func main() {
	if err := run(); err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := models.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	if cfg.MigrateOnStart {
		if err := models.Migrate(pool); err != nil {
			pool.Close()
			return err
		}
		slog.Info("migrations applied")
	}

	st := models.NewDB(pool)
	defer st.Close()

	p := poller.New(st, cfg.PollerWorkers)
	pollerDone := make(chan struct{})
	go func() {
		defer close(pollerDone)
		if err := p.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
			slog.Error("poller stopped", "err", err)
		}
	}()

	hm := controllers.NewHTTPMetrics()
	srv := &http.Server{
		Addr: cfg.HTTPAddr,
		Handler: controllers.NewRouter(&controllers.Server{
			Targets:      services.NewTargetService(st, p.Reload),
			Metrics:      services.NewMetricService(st),
			Discovery:    services.NewDiscoveryService(),
			Credentials:  services.NewOLTCredentialService(st),
			PageLayout:   services.NewPageLayoutService(st),
			AuthUsername: cfg.AuthUsername,
			AuthPassword: cfg.AuthPassword,
			DBHealth:     st.Health,
			PollerHealth: p.Health,
			HTTP:         hm,
		}, cfg.WebDir, hm),
		ReadHeaderTimeout: 5 * time.Second,
	}
	serverErr := make(chan error, 1)
	go func() {
		slog.Info("http listening", "addr", cfg.HTTPAddr)
		serverErr <- srv.ListenAndServe()
	}()

	select {
	case err := <-serverErr:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		slog.Info("shutdown signal received")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	<-pollerDone
	return nil
}
