package models

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Roles gated by the API. client is the only role scoped to a corporate.
const (
	RoleSuperadmin = "superadmin"
	RoleManager    = "manager"
	RoleClient     = "client"
)

func RoleValid(role string) bool {
	switch role {
	case RoleSuperadmin, RoleManager, RoleClient:
		return true
	}
	return false
}

var ErrDuplicateUsername = errors.New("username sudah dipakai")

// ErrCorporateNotFound reports a corporate_id that does not exist.
var ErrCorporateNotFound = errors.New("corporate tidak ditemukan")

// ErrCorporateInUse reports a corporate still referenced by users or targets.
var ErrCorporateInUse = errors.New("corporate masih dipakai user/device")

type Corporate struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
}

type User struct {
	ID           string    `json:"id"`
	Username     string    `json:"username"`
	PasswordHash string    `json:"-"`
	Role         string    `json:"role"`
	CorporateID  *string   `json:"corporate_id"`
	CreatedAt    time.Time `json:"created_at"`
}

const userCols = `id, username, password_hash, role, corporate_id, created_at`

func scanUser(row pgx.Row) (User, error) {
	var u User
	err := row.Scan(&u.ID, &u.Username, &u.PasswordHash, &u.Role, &u.CorporateID, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, ErrNotFound
	}
	return u, err
}

func (s *DB) GetUserByUsername(ctx context.Context, username string) (User, error) {
	return scanUser(s.pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE username = $1`, username))
}

func (s *DB) GetUser(ctx context.Context, id string) (User, error) {
	return scanUser(s.pool.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE id = $1`, id))
}

func (s *DB) ListUsers(ctx context.Context) ([]User, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+userCols+` FROM users ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]User, 0)
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *DB) CreateUser(ctx context.Context, u User) (User, error) {
	row := s.pool.QueryRow(ctx, `
		INSERT INTO users (username, password_hash, role, corporate_id)
		VALUES ($1, $2, $3, $4)
		RETURNING `+userCols,
		u.Username, u.PasswordHash, u.Role, u.CorporateID)
	out, err := scanUser(row)
	switch {
	case asUniqueViolation(err):
		return out, ErrDuplicateUsername
	case asForeignKeyViolation(err):
		return out, ErrCorporateNotFound
	}
	return out, err
}

func (s *DB) DeleteUser(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// CountByRole reports how many users hold a role, so callers can refuse to
// delete the last superadmin.
func (s *DB) CountByRole(ctx context.Context, role string) (int, error) {
	var n int
	err := s.pool.QueryRow(ctx, `SELECT count(*) FROM users WHERE role = $1`, role).Scan(&n)
	return n, err
}

// CountUsers reports whether any login exists yet, so startup can seed the
// first superadmin without clobbering an administrator-created account.
func (s *DB) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := s.pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&n)
	return n, err
}

func (s *DB) ListCorporates(ctx context.Context) ([]Corporate, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, name, created_at FROM corporates ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Corporate, 0)
	for rows.Next() {
		var c Corporate
		if err := rows.Scan(&c.ID, &c.Name, &c.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *DB) CreateCorporate(ctx context.Context, name string) (Corporate, error) {
	var c Corporate
	err := s.pool.QueryRow(ctx, `
		INSERT INTO corporates (name) VALUES ($1)
		RETURNING id, name, created_at`, name).
		Scan(&c.ID, &c.Name, &c.CreatedAt)
	return c, err
}

func (s *DB) UpdateCorporate(ctx context.Context, id, name string) (Corporate, error) {
	var c Corporate
	err := s.pool.QueryRow(ctx, `
		UPDATE corporates SET name = $2 WHERE id = $1
		RETURNING id, name, created_at`, id, name).
		Scan(&c.ID, &c.Name, &c.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Corporate{}, ErrNotFound
	}
	return c, err
}

func (s *DB) DeleteCorporate(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM corporates WHERE id = $1`, id)
	if asForeignKeyViolation(err) {
		return ErrCorporateInUse
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
