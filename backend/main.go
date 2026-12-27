package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
	// Embed the IANA zone database: the runtime image has no tzdata, so
	// time.LoadLocation for a browser's zone would fail there.
	_ "time/tzdata"

	"zentmonitor/config"
	"zentmonitor/controllers"
	"zentmonitor/models"
	"zentmonitor/netflow"
	"zentmonitor/poller"
	"zentmonitor/services"
	"zentmonitor/topology"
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

	users := services.NewUserService(st)
	if seeded, err := users.SeedSuperadmin(ctx, cfg.SeedSuperadminUsername, cfg.SeedSuperadminPassword); err != nil {
		slog.Warn("superadmin seed skipped", "err", err)
	} else if seeded {
		slog.Warn("superadmin seeded; change its password before production",
			"username", cfg.SeedSuperadminUsername)
	} else if n, err := st.CountUsers(ctx); err == nil && n == 0 {
		slog.Warn("no users exist and no AUTH_PASSWORD set; login is impossible until you seed an account")
	}

	jwtSecret, err := jwtSecret(cfg.JWTSecret)
	if err != nil {
		return err
	}

	// The logo directory must exist for the upload handler to write into. A
	// path that cannot be prepared is fatal only when it is used, but creating
	// it eagerly surfaces a bad mount at boot instead of on first upload.
	if dir := filepath.Dir(cfg.CompanyLogoPath); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("prepare logo dir %s: %w", dir, err)
		}
	}

	push := services.NewPushService(st, cfg.VAPIDPublicKey, cfg.VAPIDPrivateKey, cfg.VAPIDSubject, cfg.PushAllowedHosts)
	if push.Enabled() {
		slog.Info("web push enabled")
	}
	problems := services.NewProblemService(st, cfg.ProblemRetentionDays, push,
		services.NewWebhookNotifier(st, cfg.NotifyWebhookURL, cfg.NotifyWebhookSecret))

	// pollerStore routes problem writes through ProblemService so device-down
	// problems trigger Web Push; everything else delegates to *models.DB.
	p := poller.New(pollerStore{DB: st, problems: problems}, cfg.PollerWorkers)
	pollerDone := make(chan struct{})
	go func() {
		defer close(pollerDone)
		if err := p.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
			slog.Error("poller stopped", "err", err)
		}
	}()

	geo := services.NewGeoIP(cfg.GeoIPDBPath, cfg.IPInfoToken)
	defer geo.Close()
	if cfg.GeoIPAutoUpdate && cfg.GeoIPDBPath != "" {
		interval := time.Duration(cfg.GeoIPUpdateInterval) * time.Hour
		go geo.StartAutoUpdate(ctx, interval)
	}

	// NetFlow is push-based (UDP) and separate from the pull poller; a bind
	// failure is logged rather than fatal so the rest of the app still starts.
	// Destination IPs are resolved to AS names through the local IPinfo MMDB.
	flows := netflow.New(st, cfg.NetflowListen, geo, cfg.NetflowLocalPrefixes)
	netflowDone := make(chan struct{})
	if cfg.NetflowListen != "" {
		go func() {
			defer close(netflowDone)
			if err := flows.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
				slog.Error("netflow stopped", "err", err)
			}
		}()
	} else {
		close(netflowDone)
	}

	// Topology discovery runs outside the main metric poller so slow SNMP
	// neighbor walks never impact SLA availability polling.
	topoRunner := topology.NewRunner(
		st,
		topology.SNMPCollector{},
		cfg.TopologyWorkers,
		time.Duration(cfg.TopologyScanInterval)*time.Minute,
		cfg.TopologyStaleMisses,
		time.Duration(cfg.TopologyPruneDays)*24*time.Hour,
	)
	topoDone := make(chan struct{})
	if cfg.TopologyEnabled {
		go func() {
			defer close(topoDone)
			if err := topoRunner.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
				slog.Error("topology runner stopped", "err", err)
			}
		}()
	} else {
		close(topoDone)
	}

	// Hourly, not daily: an idle app problem should turn "Pulih" within an hour
	// of its 24h idle mark, not up to a day later.
	go problems.StartRetention(ctx, time.Hour)

	hm := controllers.NewHTTPMetrics()
	srv := &http.Server{
		Addr: cfg.HTTPAddr,
		Handler: controllers.NewRouter(&controllers.Server{
			Targets:         services.NewTargetService(st, p.Reload, geo),
			Metrics:         services.NewMetricService(st),
			Incidents:       services.NewIncidentService(st),
			Discovery:       services.NewDiscoveryService(),
			Credentials:     services.NewOLTCredentialService(st),
			Vendors:         services.NewVendorService(st),
			PageLayout:      services.NewPageLayoutService(st),
			Auth:            services.NewAuthService(st, jwtSecret),
			Users:           users,
			Problems:        problems,
			Push:            push,
			Flows:           services.NewFlowService(st),
			Settings:        services.NewSettingsService(st),
			Topology:        services.NewTopologyService(st, topoRunner),
			Storage:         services.NewR2Storage(cfg.R2AccountID, cfg.R2Bucket, cfg.R2AccessKeyID, cfg.R2SecretAccessKey),
			DBHealth:        st.Health,
			PollerHealth:    p.Health,
			HTTP:            hm,
			CompanyName:     cfg.CompanyName,
			CompanyLogoPath: cfg.CompanyLogoPath,
			Production:      cfg.IsProduction(),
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
	<-netflowDone
	<-topoDone
	return nil
}

// pollerStore embeds *models.DB and overrides problem writes so device-down
// problems go through ProblemService (and trigger Web Push). Recovery stays a
// plain DB update.
type pollerStore struct {
	*models.DB
	problems *services.ProblemService
}

func (s pollerStore) RecordProblem(ctx context.Context, in models.ProblemInput) (bool, string, error) {
	return s.problems.RecordProblem(ctx, in)
}

func (s pollerStore) ResolveTargetProblems(ctx context.Context, targetID string) error {
	return s.problems.ResolveTarget(ctx, targetID)
}

// jwtSecret prefers the configured secret and otherwise generates a random one
// so dev runs without JWT_SECRET. Production is rejected earlier in config.Load,
// so this only ever mints a throwaway dev secret; RNG failure is fatal rather
// than falling back to a forgeable constant.
func jwtSecret(configured string) ([]byte, error) {
	if configured != "" {
		return []byte(configured), nil
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return nil, fmt.Errorf("generate dev jwt secret: %w", err)
	}
	slog.Warn("JWT_SECRET not set; generated a random secret (tokens reset on restart). Set JWT_SECRET for production.")
	return []byte(hex.EncodeToString(buf)), nil
}
