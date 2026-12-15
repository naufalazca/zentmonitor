package models

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

const vendorCols = `id, name, created_at, updated_at`

// Vendor is a third party whose link may carry a monitored device.
type Vendor struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (s *DB) ListVendors(ctx context.Context) ([]Vendor, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+vendorCols+` FROM vendors ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Vendor, 0)
	for rows.Next() {
		v, err := scanVendor(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *DB) GetVendor(ctx context.Context, id string) (Vendor, error) {
	v, err := scanVendor(s.pool.QueryRow(ctx, `SELECT `+vendorCols+` FROM vendors WHERE id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Vendor{}, ErrNotFound
	}
	return v, err
}

func (s *DB) CreateVendor(ctx context.Context, v Vendor) (Vendor, error) {
	row := s.pool.QueryRow(ctx, `
		INSERT INTO vendors (name) VALUES ($1)
		RETURNING `+vendorCols, v.Name)
	return scanVendor(row)
}

func (s *DB) UpdateVendor(ctx context.Context, v Vendor) (Vendor, error) {
	row := s.pool.QueryRow(ctx, `
		UPDATE vendors SET name = $1, updated_at = now()
		WHERE id = $2
		RETURNING `+vendorCols, v.Name, v.ID)
	out, err := scanVendor(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, ErrNotFound
	}
	return out, err
}

func (s *DB) DeleteVendor(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM vendors WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func scanVendor(row pgx.Row) (Vendor, error) {
	var v Vendor
	err := row.Scan(&v.ID, &v.Name, &v.CreatedAt, &v.UpdatedAt)
	return v, err
}
