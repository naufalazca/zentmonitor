package services

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"zentmonitor/models"
)

// ErrPushRateLimited is returned when the caller sends test notifications too
// frequently.
var ErrPushRateLimited = errors.New("terlalu sering mengirim notifikasi tes; coba lagi nanti")

const (
	maxPushEndpointLen = 2048
	maxPushKeyLen      = 256
	pushTestCooldown   = 3 * time.Second
)

// pushRoles are the users who receive device-down pushes: the same roles that
// can read the problem log.
var pushRoles = []string{models.RoleSuperadmin, models.RoleManager}

// PushService stores browser Web Push subscriptions and sends notifications.
// Disabled (Enabled false) when VAPID keys are unset: every method no-ops, so
// dev and older deployments work unchanged.
type PushService struct {
	db           *models.DB
	publicKey    string
	privateKey   string
	subject      string
	allowed      []string
	client       *http.Client
	testMu       sync.Mutex
	testLast     map[string]time.Time
	testCooldown time.Duration
}

// NewPushService builds the service. Empty keys disable it; subject falls back
// to an https URL because Web Push requires a contact URI (mailto: or https:).
func NewPushService(db *models.DB, publicKey, privateKey, subject string, allowedHosts []string) *PushService {
	subject = strings.TrimSpace(subject)
	if subject == "" {
		subject = "https://zentmonitor.local"
	}
	allowed := make([]string, 0, len(allowedHosts))
	for _, h := range allowedHosts {
		if h = strings.ToLower(strings.TrimSpace(h)); h != "" {
			allowed = append(allowed, h)
		}
	}
	return &PushService{
		db:         db,
		publicKey:  strings.TrimSpace(publicKey),
		privateKey: strings.TrimSpace(privateKey),
		subject:    subject,
		allowed:    allowed,
		client: &http.Client{
			Timeout: 10 * time.Second,
			// Never follow redirects: a redirect could bounce the server-side
			// POST to an internal host or downgrade it to plain HTTP.
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		testLast:     make(map[string]time.Time),
		testCooldown: pushTestCooldown,
	}
}

func (s *PushService) Enabled() bool {
	return s != nil && s.publicKey != "" && s.privateKey != "" && s.db != nil
}

func (s *PushService) PublicKey() string { return s.publicKey }

// Subscribe validates and stores one browser subscription for the user.
func (s *PushService) Subscribe(ctx context.Context, userID, endpoint, p256dh, auth string) error {
	endpoint = strings.TrimSpace(endpoint)
	p256dh = strings.TrimSpace(p256dh)
	auth = strings.TrimSpace(auth)
	if endpoint == "" || p256dh == "" || auth == "" {
		return &ValidationError{Msg: "subscription tidak lengkap"}
	}
	if len(endpoint) > maxPushEndpointLen || len(p256dh) > maxPushKeyLen || len(auth) > maxPushKeyLen {
		return &ValidationError{Msg: "subscription tidak valid"}
	}
	if !s.endpointAllowed(endpoint) {
		return &ValidationError{Msg: "endpoint push tidak diizinkan"}
	}
	if !validP256dh(p256dh) || !validAuthSecret(auth) {
		return &ValidationError{Msg: "kunci subscription tidak valid"}
	}
	return s.db.SavePushSubscription(ctx, userID, endpoint, p256dh, auth)
}

// endpointAllowed reports whether an endpoint is HTTPS and its host matches
// the configured push-service allowlist.
func (s *PushService) endpointAllowed(endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	for _, allowed := range s.allowed {
		if allowed == host {
			return true
		}
		if suffix, ok := strings.CutPrefix(allowed, "*."); ok {
			if strings.HasSuffix(host, "."+suffix) && len(host) > len(suffix)+1 {
				return true
			}
		}
	}
	return false
}

func decodeBase64Key(v string) ([]byte, bool) {
	v = strings.TrimRight(strings.TrimSpace(v), "=")
	if v == "" {
		return nil, false
	}
	b, err := base64.RawURLEncoding.DecodeString(v)
	if err != nil {
		b, err = base64.RawStdEncoding.DecodeString(v)
		if err != nil {
			return nil, false
		}
	}
	return b, true
}

// validP256dh checks the subscription public key is an uncompressed P-256 point.
func validP256dh(v string) bool {
	b, ok := decodeBase64Key(v)
	return ok && len(b) == 65 && b[0] == 0x04
}

// validAuthSecret checks the subscription auth secret is a 16-byte value.
func validAuthSecret(v string) bool {
	b, ok := decodeBase64Key(v)
	return ok && len(b) == 16
}

func endpointHost(endpoint string) string {
	if u, err := url.Parse(endpoint); err == nil {
		return u.Hostname()
	}
	return ""
}

// pushErrorDetail strips the endpoint URL (a bearer-like capability token)
// from transport errors before logging.
func pushErrorDetail(err error, endpoint string) string {
	var ue *url.Error
	if errors.As(err, &ue) && ue.Err != nil {
		return ue.Err.Error()
	}
	if endpoint != "" {
		return strings.ReplaceAll(err.Error(), endpoint, "[endpoint]")
	}
	return err.Error()
}

func (s *PushService) Unsubscribe(ctx context.Context, userID, endpoint string) error {
	if strings.TrimSpace(endpoint) == "" {
		return &ValidationError{Msg: "endpoint wajib diisi"}
	}
	return s.db.DeletePushSubscription(ctx, userID, endpoint)
}

type pushPayload struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	URL   string `json:"url"`
	Tag   string `json:"tag"`
}

// NotifyProblem pushes a newly opened problem to every subscribed manager and
// superadmin. Fire-and-forget: runs in its own goroutine with a fresh context
// so a slow push service never blocks the poller. created=false (repeat
// occurrence) is ignored.
func (s *PushService) NotifyProblem(ctx context.Context, in models.ProblemInput, targetName string, created bool) {
	if !s.Enabled() || !created || in.Source != "poller" || !downKinds[in.Kind] {
		return
	}
	go s.send(context.WithoutCancel(ctx), in, targetName)
}

func (s *PushService) send(ctx context.Context, in models.ProblemInput, targetName string) {
	if err := s.deliver(ctx, func(sctx context.Context) ([]models.PushSubscription, error) {
		return s.db.ListPushSubscriptions(sctx, pushRoles)
	}, problemPayload(in, targetName)); err != nil {
		slog.Warn("push: notify failed", "err", err)
	}
}

func problemPayload(in models.ProblemInput, targetName string) pushPayload {
	name := targetName
	if name == "" {
		name = "Sistem"
	}
	return pushPayload{
		Title: "Perangkat down: " + name,
		Body:  in.Message,
		URL:   "/problems",
		Tag:   in.Fingerprint,
	}
}

// SendTest pushes a test notification to the caller's own subscriptions and
// returns an error when none could be delivered.
func (s *PushService) SendTest(ctx context.Context, userID string) error {
	if !s.Enabled() {
		return &ValidationError{Msg: "notifikasi push belum dikonfigurasi di server"}
	}
	if !s.allowTest(userID) {
		return ErrPushRateLimited
	}
	payload := pushPayload{
		Title: "Tes notifikasi Zentmonitor",
		Body:  "Notifikasi push berfungsi.",
		URL:   "/problems",
		Tag:   "test",
	}
	err := s.deliver(ctx, func(sctx context.Context) ([]models.PushSubscription, error) {
		subs, err := s.db.ListPushSubscriptionsForUser(sctx, userID)
		if err == nil && len(subs) == 0 {
			return nil, &ValidationError{Msg: "belum ada subscription; aktifkan notifikasi di browser ini dulu"}
		}
		return subs, err
	}, payload)
	return err
}

func (s *PushService) allowTest(userID string) bool {
	if s.testCooldown <= 0 {
		return true
	}
	now := time.Now()
	s.testMu.Lock()
	defer s.testMu.Unlock()
	if last, ok := s.testLast[userID]; ok && now.Sub(last) < s.testCooldown {
		return false
	}
	if len(s.testLast) > 1000 {
		for id, t := range s.testLast {
			if now.Sub(t) >= s.testCooldown {
				delete(s.testLast, id)
			}
		}
	}
	s.testLast[userID] = now
	return true
}

// deliver loads the target subscriptions and sends payload to each, pruning
// dead endpoints (404/410). Returns an error if nothing was delivered.
func (s *PushService) deliver(ctx context.Context, load func(context.Context) ([]models.PushSubscription, error), payload pushPayload) error {
	sctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
	defer cancel()
	subs, err := load(sctx)
	if err != nil {
		return err
	}
	if len(subs) == 0 {
		return nil
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	opts := &webpush.Options{
		Subscriber:      s.subject,
		VAPIDPublicKey:  s.publicKey,
		VAPIDPrivateKey: s.privateKey,
		TTL:             3600,
		Urgency:         webpush.UrgencyHigh,
		HTTPClient:      s.client,
	}
	var delivered int
	var lastErr error
	for _, sub := range subs {
		// Re-check at send time: rows may predate an allowlist change.
		if !s.endpointAllowed(sub.Endpoint) {
			slog.Warn("push: endpoint host not allowed", "host", endpointHost(sub.Endpoint))
			// Drop rows that predate an allowlist change so they stop being fanned out.
			if err := s.db.DeletePushSubscriptionByEndpoint(sctx, sub.Endpoint); err != nil {
				slog.Warn("push: prune disallowed failed", "err", err)
			}
			lastErr = &ValidationError{Msg: "endpoint push tidak diizinkan"}
			continue
		}
		resp, err := webpush.SendNotificationWithContext(sctx, raw, &webpush.Subscription{
			Endpoint: sub.Endpoint,
			Keys:     webpush.Keys{P256dh: sub.P256dh, Auth: sub.Auth},
		}, opts)
		if err != nil {
			lastErr = &ValidationError{Msg: "gagal menghubungi push service"}
			slog.Warn("push: send failed", "host", endpointHost(sub.Endpoint), "err", pushErrorDetail(err, sub.Endpoint))
			continue
		}
		resp.Body.Close()
		// 404/410 means the browser dropped the subscription; prune it so the
		// table does not accumulate dead endpoints.
		if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
			if err := s.db.DeletePushSubscriptionByEndpoint(sctx, sub.Endpoint); err != nil {
				slog.Warn("push: prune failed", "err", err)
			}
			lastErr = &ValidationError{Msg: "subscription sudah tidak berlaku; aktifkan ulang notifikasi"}
			continue
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			lastErr = &ValidationError{Msg: fmt.Sprintf("push service menolak (%d)", resp.StatusCode)}
			slog.Warn("push: unexpected status", "status", resp.StatusCode)
			continue
		}
		delivered++
	}
	if delivered == 0 {
		if lastErr != nil {
			return lastErr
		}
		return &ValidationError{Msg: "gagal mengirim notifikasi"}
	}
	return nil
}
