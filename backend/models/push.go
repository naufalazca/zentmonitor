package models

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// PushSubscription is one browser's Web Push endpoint plus its encryption keys.
type PushSubscription struct {
	Endpoint string
	P256dh   string
	Auth     string
}

// SavePushSubscription upserts a browser subscription for a user. The same
// browser endpoint re-subscribed by another login moves to that user.
func (s *DB) SavePushSubscription(ctx context.Context, userID, endpoint, p256dh, auth string) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
		VALUES ($1::uuid, $2, $3, $4)
		ON CONFLICT (endpoint) DO UPDATE
		SET user_id = EXCLUDED.user_id,
		    p256dh   = EXCLUDED.p256dh,
		    auth     = EXCLUDED.auth`,
		userID, endpoint, p256dh, auth)
	return err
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
