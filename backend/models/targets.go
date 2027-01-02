package models

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
)

var ErrNotFound = errors.New("not found")

// ErrInvalidTargetID reports a malformed target filter, so callers can answer
// 400 instead of surfacing the ::uuid cast failure as a 500.
var ErrInvalidTargetID = errors.New("invalid target_id")

const targetCols = `id, name, kind, config, interval_seconds, timeout_seconds, enabled, corporate_id, created_at, ip_asn, as_name, as_domain, country_code, country, vendor_id, circuit_id, sla_target_pct`

// targetColsWithCredential joins the credential host so script targets can show
// which OLT they poll. Every column is qualified with t. — both tables share
// id/name/created_at, so unqualified references are ambiguous. RETURNING on
// INSERT/UPDATE still uses the unqualified targetCols (no join there).
var targetColsWithCredential = `t.` + strings.ReplaceAll(targetCols, ", ", ", t.") + `, c.host`

const targetFrom = ` FROM targets t LEFT JOIN olt_credentials c
	ON c.id::text = t.config->>'credential_id'`

func (s *DB) ListTargets(ctx context.Context) ([]Target, error) {
	return s.listTargets(ctx, "")
}

// ListTargetsByCorporate scopes the list to one corporate; an empty id returns
// every target (global roles).
func (s *DB) ListTargetsByCorporate(ctx context.Context, corporateID string) ([]Target, error) {
	return s.listTargets(ctx, corporateID)
}

func (s *DB) listTargets(ctx context.Context, corporateID string) ([]Target, error) {
	var rows pgx.Rows
	var err error
	if corporateID == "" {
		rows, err = s.pool.Query(ctx, `SELECT `+targetColsWithCredential+targetFrom+` ORDER BY t.created_at`)
	} else {
		rows, err = s.pool.Query(ctx, `SELECT `+targetColsWithCredential+targetFrom+` WHERE t.corporate_id = $1 ORDER BY t.created_at`, corporateID)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanTargets(rows)
}

func (s *DB) GetTarget(ctx context.Context, id string) (Target, error) {
	row := s.pool.QueryRow(ctx, `SELECT `+targetColsWithCredential+targetFrom+` WHERE t.id = $1`, id)
	t, err := scanTarget(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

// TargetNotifyInfo returns only the fields safe to hand to an external
// webhook: device name, vendor name and circuit id (CID). Empty strings when
// the target has no vendor/CID. Target config and credential data never leave
// through here.
func (s *DB) TargetNotifyInfo(ctx context.Context, id string) (device, vendor, cid string, err error) {
	err = s.pool.QueryRow(ctx, `
		SELECT t.name, COALESCE(v.name, ''), COALESCE(t.circuit_id, '')
		FROM targets t LEFT JOIN vendors v ON v.id = t.vendor_id
		WHERE t.id = $1`, id).Scan(&device, &vendor, &cid)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", "", ErrNotFound
	}
	return device, vendor, cid, err
}

func (s *DB) CreateTarget(ctx context.Context, t Target) (Target, error) {
	row := s.pool.QueryRow(ctx, `
		INSERT INTO targets (name, kind, config, interval_seconds, timeout_seconds, enabled, corporate_id, ip_asn, as_name, as_domain, country_code, country, vendor_id, circuit_id, sla_target_pct)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
		RETURNING `+targetCols+`, (SELECT c.host FROM olt_credentials c WHERE c.id::text = targets.config->>'credential_id')`,
		t.Name, t.Kind, []byte(t.Config), t.IntervalSeconds, t.TimeoutSeconds, t.Enabled, t.CorporateID,
		t.IPASN, t.ASName, t.ASDomain, t.CountryCode, t.Country, t.VendorID, t.CircuitID, t.SLATargetPct)
	return scanTarget(row)
}

func (s *DB) UpdateTarget(ctx context.Context, t Target) (Target, error) {
	row := s.pool.QueryRow(ctx, `
		UPDATE targets
		SET name=$1, kind=$2, config=$3, interval_seconds=$4, timeout_seconds=$5, enabled=$6, corporate_id=$7,
		    ip_asn=$8, as_name=$9, as_domain=$10, country_code=$11, country=$12, vendor_id=$13, circuit_id=$14,
		    sla_target_pct=$15
		WHERE id=$16
		RETURNING `+targetCols+`, (SELECT c.host FROM olt_credentials c WHERE c.id::text = targets.config->>'credential_id')`,
		t.Name, t.Kind, []byte(t.Config), t.IntervalSeconds, t.TimeoutSeconds, t.Enabled, t.CorporateID,
		t.IPASN, t.ASName, t.ASDomain, t.CountryCode, t.Country, t.VendorID, t.CircuitID, t.SLATargetPct, t.ID)
	out, err := scanTarget(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, ErrNotFound
	}
	return out, err
}

func (s *DB) DeleteTarget(ctx context.Context, id string) error {
	// Close its open problems first: the FK now nulls target_id instead of
	// deleting the rows, and ResolveTargetProblems can never match a NULL
	// target_id, so an open row would stay "Terbuka" forever.
	if _, err := s.pool.Exec(ctx, `
		UPDATE problems SET resolved_at = now()
		 WHERE target_id = $1 AND resolved_at IS NULL`, id); err != nil {
		return err
	}
	tag, err := s.pool.Exec(ctx, `DELETE FROM targets WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func scanTarget(row pgx.Row) (Target, error) {
	var t Target
	var cfg []byte
	var credHost *string
	err := row.Scan(&t.ID, &t.Name, &t.Kind, &cfg, &t.IntervalSeconds, &t.TimeoutSeconds, &t.Enabled, &t.CorporateID, &t.CreatedAt,
		&t.IPASN, &t.ASName, &t.ASDomain, &t.CountryCode, &t.Country, &t.VendorID, &t.CircuitID, &t.SLATargetPct, &credHost)
	if credHost != nil {
		t.CredentialHost = *credHost
	}
	t.Config = cfg
	return t, err
}

func scanTargets(rows pgx.Rows) ([]Target, error) {
	out := make([]Target, 0)
	for rows.Next() {
		var t Target
		var cfg []byte
		var credHost *string
		if err := rows.Scan(&t.ID, &t.Name, &t.Kind, &cfg, &t.IntervalSeconds, &t.TimeoutSeconds, &t.Enabled, &t.CorporateID, &t.CreatedAt,
			&t.IPASN, &t.ASName, &t.ASDomain, &t.CountryCode, &t.Country, &t.VendorID, &t.CircuitID, &t.SLATargetPct, &credHost); err != nil {
			return nil, err
		}
		if credHost != nil {
			t.CredentialHost = *credHost
		}
		t.Config = cfg
		out = append(out, t)
	}
	return out, rows.Err()
}
