package services

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"zentmonitor/models"
)

// pushRoles are the users who receive device-down pushes: the same roles that
// can read the problem log.
var pushRoles = []string{models.RoleSuperadmin, models.RoleManager}

// PushService stores browser Web Push subscriptions and sends notifications.
// Disabled (Enabled false) when VAPID keys are unset: every method no-ops, so
// dev and older deployments work unchanged.
type PushService struct {
	db         *models.DB
	publicKey  string
	privateKey string
	subject    string
	client     *http.Client
}

// NewPushService builds the service. Empty keys disable it; subject falls back
// to an https URL because Web Push requires a contact URI (mailto: or https:).
func NewPushService(db *models.DB, publicKey, privateKey, subject string) *PushService {
	subject = strings.TrimSpace(subject)
	if subject == "" {
		subject = "https://zentmonitor.local"
	}
	return &PushService{
		db:         db,
		publicKey:  strings.TrimSpace(publicKey),
		privateKey: strings.TrimSpace(privateKey),
		subject:    subject,
		client:     &http.Client{Timeout: 10 * time.Second},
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
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return &ValidationError{Msg: "endpoint tidak valid"}
	}
	return s.db.SavePushSubscription(ctx, userID, endpoint, p256dh, auth)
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
	if !s.Enabled() || !created || in.Source != "poller" {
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
		resp, err := webpush.SendNotificationWithContext(sctx, raw, &webpush.Subscription{
			Endpoint: sub.Endpoint,
			Keys:     webpush.Keys{P256dh: sub.P256dh, Auth: sub.Auth},
		}, opts)
		if err != nil {
			lastErr = err
			slog.Warn("push: send failed", "err", err)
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
