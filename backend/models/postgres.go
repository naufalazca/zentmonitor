package models

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

func NewPool(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	// Force a custom plan for every statement. pgx caches prepared statements,
	// and after 5 executions Postgres switches to a generic plan — which for the
	// metrics range query is 2x slower, because the generic plan cannot use the
	// target_id/ts index selectively: measured 1211ms generic vs 575ms custom for
	// one target over 7 days (planning costs 1.7ms by comparison). The queries on
	// this app are few and each one is worth planning per call.
	cfg.ConnConfig.RuntimeParams["plan_cache_mode"] = "force_custom_plan"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	pctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := pool.Ping(pctx); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}

type DB struct {
	pool *pgxpool.Pool
}

func NewDB(pool *pgxpool.Pool) *DB {
	return &DB{pool: pool}
}

func (s *DB) Close() {
	s.pool.Close()
}

// asUniqueViolation reports a postgres 23505 (unique constraint) error.
func asUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// asForeignKeyViolation reports a postgres 23503 (foreign key) error, e.g. a
// user pointing at a corporate that does not exist.
func asForeignKeyViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23503"
}
