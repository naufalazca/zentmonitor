package models

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

const oltCredentialCols = `id, name, kind, host, port, username, password, created_at, updated_at`

func (s *DB) ListOLTCredentials(ctx context.Context) ([]OLTCredential, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+oltCredentialCols+` FROM olt_credentials ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]OLTCredential, 0)
	for rows.Next() {
		c, err := scanOLTCredential(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *DB) GetOLTCredential(ctx context.Context, id string) (OLTCredential, error) {
	row := s.pool.QueryRow(ctx, `SELECT `+oltCredentialCols+` FROM olt_credentials WHERE id = $1`, id)
	c, err := scanOLTCredential(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

func (s *DB) CreateOLTCredential(ctx context.Context, c OLTCredential) (OLTCredential, error) {
	row := s.pool.QueryRow(ctx, `
		INSERT INTO olt_credentials (name, kind, host, port, username, password)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING `+oltCredentialCols,
		c.Name, c.Kind, c.Host, c.Port, c.Username, c.Password)
	return scanOLTCredential(row)
}

func (s *DB) UpdateOLTCredential(ctx context.Context, c OLTCredential) (OLTCredential, error) {
	row := s.pool.QueryRow(ctx, `
		UPDATE olt_credentials
		SET name=$1, kind=$2, host=$3, port=$4, username=$5, password=$6, updated_at=now()
		WHERE id=$7
		RETURNING `+oltCredentialCols,
		c.Name, c.Kind, c.Host, c.Port, c.Username, c.Password, c.ID)
	out, err := scanOLTCredential(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, ErrNotFound
	}
	return out, err
}

func (s *DB) DeleteOLTCredential(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM olt_credentials WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func scanOLTCredential(row pgx.Row) (OLTCredential, error) {
	var c OLTCredential
	err := row.Scan(&c.ID, &c.Name, &c.Kind, &c.Host, &c.Port, &c.Username, &c.Password, &c.CreatedAt, &c.UpdatedAt)
	return c, err
}
