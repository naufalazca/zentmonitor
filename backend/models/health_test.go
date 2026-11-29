package models

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestHealthUnreachable(t *testing.T) {
	cfg, err := pgxpool.ParseConfig("postgres://user:pass@127.0.0.1:1/none?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	h := NewDB(pool).Health(context.Background())
	if h.Reachable || h.Error == "" {
		t.Fatalf("unreachable pool should report reachable=false with an error: %+v", h)
	}
}
