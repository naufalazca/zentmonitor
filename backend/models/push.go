package models

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// MaxPushSubscriptionsPerUser caps stored browser endpoints per account so a
// single manager cannot grow the fan-out list without bound.
const MaxPushSubscriptionsPerUser = 10

// ErrPushEndpointOwned is returned when an endpoint already belongs to another
// user: a browser must log out (which unsubscribes) before another account can
// claim the same endpoint.
var ErrPushEndpointOwned = errors.New("subscription milik akun lain")

// ErrPushSubscriptionLimit is returned when the user already has the maximum
// number of stored browser subscriptions.
var ErrPushSubscriptionLimit = errors.New("terlalu banyak subscription notifikasi")

// PushSubscription is one browser's Web Push endpoint plus its encryption keys.
type PushSubscription struct {
	Endpoint string
	P256dh   string
	Auth     string
}

// SavePushSubscription upserts a browser subscription for its owner. An
// endpoint already owned by another user is rejected rather than silently
// reassigned, so a leaked endpoint cannot hijack or suppress another account's
// notifications.
func (s *DB) SavePushSubscription(ctx context.Context, userID, endpoint, p256dh, auth string) error {
	tag, err := s.pool.Exec(ctx, `
		INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
		SELECT $1::uuid, $2, $3, $4
		 WHERE (SELECT count(*) FROM push_subscriptions
		         WHERE user_id = $1::uuid AND endpoint <> $2) < $5
		ON CONFLICT (endpoint) DO UPDATE
		SET p256dh = EXCLUDED.p256dh,
		    auth   = EXCLUDED.auth
		WHERE push_subscriptions.user_id = EXCLUDED.user_id`,
		userID, endpoint, p256dh, auth, MaxPushSubscriptionsPerUser)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var ownedByOther bool
		err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND user_id <> $2::uuid)`, endpoint, userID).Scan(&ownedByOther)
		if err != nil {
			return err
		}
		if ownedByOther {
			return ErrPushEndpointOwned
		}
		return ErrPushSubscriptionLimit
	}
	return nil
}

// DeletePushSubscription removes a browser subscription owned by the user.
func (s *DB) DeletePushSubscription(ctx context.Context, userID, endpoint string) error {
	_, err := s.pool.Exec(ctx, `
		DELETE FROM push_subscriptions
		 WHERE endpoint = $1 AND user_id = $2::uuid`, endpoint, userID)
	return err
}

// DeletePushSubscriptionByEndpoint drops a dead endpoint reported by the push
// service (404/410), regardless of who owns it.
func (s *DB) DeletePushSubscriptionByEndpoint(ctx context.Context, endpoint string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM push_subscriptions WHERE endpoint = $1`, endpoint)
	return err
}

// ListPushSubscriptions returns every subscription owned by a user in roles.
func (s *DB) ListPushSubscriptions(ctx context.Context, roles []string) ([]PushSubscription, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT ps.endpoint, ps.p256dh, ps.auth
		  FROM push_subscriptions ps
		  JOIN users u ON u.id = ps.user_id
		 WHERE u.role = ANY($1)`, roles)
	if err != nil {
		return nil, err
	}
	return scanPushSubscriptions(rows)
}

// ListPushSubscriptionsForUser returns the caller's own subscriptions, used by
// the "send test notification" action.
func (s *DB) ListPushSubscriptionsForUser(ctx context.Context, userID string) ([]PushSubscription, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT endpoint, p256dh, auth
		  FROM push_subscriptions
		 WHERE user_id = $1::uuid`, userID)
	if err != nil {
		return nil, err
	}
	return scanPushSubscriptions(rows)
}

func scanPushSubscriptions(rows pgx.Rows) ([]PushSubscription, error) {
	defer rows.Close()
	var out []PushSubscription
	for rows.Next() {
		var sub PushSubscription
		if err := rows.Scan(&sub.Endpoint, &sub.P256dh, &sub.Auth); err != nil {
			return nil, err
		}
		out = append(out, sub)
	}
	return out, rows.Err()
}
