package models

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Direction values for FlowASAggregate: relative to the monitored/local
// network, not the packet header.
const (
	FlowDownload = "download" // remote AS -> local
	FlowUpload   = "upload"   // local -> remote AS
)

// FlowASAggregate is one pre-aggregated minute bucket of traffic between the
// monitored network and a remote AS, written by the NetFlow listener.
type FlowASAggregate struct {
	Bucket    time.Time `json:"bucket"`
	Exporter  string    `json:"exporter"`
	Direction string    `json:"direction"`
	ASN       string    `json:"asn"`
	ASName    string    `json:"as_name"`
	Country   string    `json:"country"`
	Bytes     int64     `json:"bytes"`
	Packets   int64     `json:"packets"`
	Flows     int64     `json:"flows"`
}

// FlowFilter bounds an AS usage query. Timestamps are UTC. ASN narrows the
// per-IP breakdown inside one AS.
type FlowFilter struct {
	From        time.Time
	To          time.Time
	CorporateID string
	TargetID    string
	ASN         string
	Limit       int
}

// FlowASIPAggregate is one pre-aggregated minute bucket of traffic between the
// monitored network and one remote IP inside an AS.
type FlowASIPAggregate struct {
	Bucket    time.Time `json:"bucket"`
	Exporter  string    `json:"exporter"`
	Direction string    `json:"direction"`
	ASN       string    `json:"asn"`
	IP        string    `json:"ip"`
	Bytes     int64     `json:"bytes"`
	Packets   int64     `json:"packets"`
	Flows     int64     `json:"flows"`
}

// FlowASIPUsage is the download/upload traffic with one remote IP in the window.
type FlowASIPUsage struct {
	IP              string `json:"ip"`
	DownloadBytes   int64  `json:"download_bytes"`
	UploadBytes     int64  `json:"upload_bytes"`
	TotalBytes      int64  `json:"total_bytes"`
	DownloadPackets int64  `json:"download_packets"`
	UploadPackets   int64  `json:"upload_packets"`
	Flows           int64  `json:"flows"`
}

// FlowASUsage is the download/upload traffic with one AS in the window.
// Mbps fields are average over the whole window; P95 fields are the 95th
// percentile of per-minute throughput across active minutes.
type FlowASUsage struct {
	ASN             string  `json:"asn"`
	ASName          string  `json:"as_name"`
	CountryCode     string  `json:"country_code"`
	DownloadBytes   int64   `json:"download_bytes"`
	UploadBytes     int64   `json:"upload_bytes"`
	TotalBytes      int64   `json:"total_bytes"`
	DownloadPackets int64   `json:"download_packets"`
	UploadPackets   int64   `json:"upload_packets"`
	Flows           int64   `json:"flows"`
	DownloadMbps    float64 `json:"download_mbps"`
	UploadMbps      float64 `json:"upload_mbps"`
	DownloadP95Mbps float64 `json:"download_p95_mbps"`
	UploadP95Mbps   float64 `json:"upload_p95_mbps"`
}

func (s *DB) InsertFlowASAggregates(ctx context.Context, rows []FlowASAggregate) error {
	if len(rows) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	for _, r := range rows {
		batch.Queue(`
			INSERT INTO flow_as_aggregates
				(bucket, exporter, direction, asn, as_name, country, bytes, packets, flows)
			VALUES ($1, $2::inet, $3, $4, $5, $6, $7, $8, $9)
			ON CONFLICT (bucket, exporter, direction, asn)
			DO UPDATE SET
				bytes = flow_as_aggregates.bytes + EXCLUDED.bytes,
				packets = flow_as_aggregates.packets + EXCLUDED.packets,
				flows = flow_as_aggregates.flows + EXCLUDED.flows`,
			r.Bucket, r.Exporter, r.Direction, r.ASN, r.ASName, r.Country,
			r.Bytes, r.Packets, r.Flows)
	}
	br := s.pool.SendBatch(ctx, batch)
	defer br.Close()
	for range rows {
		if _, err := br.Exec(); err != nil {
			return err
		}
	}
	return nil
}

// ListFlowASUsage returns download/upload volume per remote AS in [from,to),
// busiest total first. Exporters are matched to targets by their configured
// host so clients get the same corporate scoping as every other endpoint; an
// exporter with no matching target is only visible to global roles.
// ponytail: host is matched as text against the exporter IP, so a target
// configured with a DNS name does not link until its config carries the IP.
func (s *DB) ListFlowASUsage(ctx context.Context, f FlowFilter) ([]FlowASUsage, error) {
	where, args := flowWhere(f)
	args = append(args, f.Limit)
	limitArg := "$" + strconv.Itoa(len(args))

	// Sum exporters per minute first so a multi-exporter AS still yields one
	// minute-rate sample; p95 is then over active minutes only.
	q := `
		WITH per_min AS (
			SELECT f.bucket,
			       f.asn,
			       f.direction,
			       COALESCE(MAX(f.as_name), '') AS as_name,
			       COALESCE(MAX(f.country), '') AS country,
			       SUM(f.bytes) AS bytes,
			       SUM(f.packets) AS packets,
			       SUM(f.flows) AS flows
			FROM flow_as_aggregates f
			LEFT JOIN targets t ON COALESCE(NULLIF(t.config->>'exporter_ip', ''), t.config->>'host') = host(f.exporter)
			WHERE ` + strings.Join(where, " AND ") + `
			GROUP BY f.bucket, f.asn, f.direction
		)
		SELECT asn,
		       COALESCE(MAX(as_name), ''),
		       COALESCE(MAX(country), ''),
		       COALESCE(SUM(bytes) FILTER (WHERE direction = 'download'), 0)::bigint,
		       COALESCE(SUM(bytes) FILTER (WHERE direction = 'upload'), 0)::bigint,
		       COALESCE(SUM(bytes), 0)::bigint,
		       COALESCE(SUM(packets) FILTER (WHERE direction = 'download'), 0)::bigint,
		       COALESCE(SUM(packets) FILTER (WHERE direction = 'upload'), 0)::bigint,
		       COALESCE(SUM(flows), 0)::bigint,
		       COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY bytes * 8.0 / 60 / 1e6)
		           FILTER (WHERE direction = 'download'), 0)::float8,
		       COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY bytes * 8.0 / 60 / 1e6)
		           FILTER (WHERE direction = 'upload'), 0)::float8
		FROM per_min
		GROUP BY asn
		ORDER BY SUM(bytes) DESC
		LIMIT ` + limitArg

	rows, err := s.pool.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	windowSeconds := f.To.Sub(f.From).Seconds()
	out := make([]FlowASUsage, 0)
	for rows.Next() {
		var r FlowASUsage
		if err := rows.Scan(&r.ASN, &r.ASName, &r.CountryCode,
			&r.DownloadBytes, &r.UploadBytes, &r.TotalBytes,
			&r.DownloadPackets, &r.UploadPackets, &r.Flows,
			&r.DownloadP95Mbps, &r.UploadP95Mbps); err != nil {
			return nil, err
		}
		if windowSeconds > 0 {
			r.DownloadMbps = float64(r.DownloadBytes) * 8 / windowSeconds / 1e6
			r.UploadMbps = float64(r.UploadBytes) * 8 / windowSeconds / 1e6
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *DB) InsertFlowASIPAggregates(ctx context.Context, rows []FlowASIPAggregate) error {
	if len(rows) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	for _, r := range rows {
		batch.Queue(`
			INSERT INTO flow_ip_aggregates
				(bucket, exporter, direction, asn, ip, bytes, packets, flows)
			VALUES ($1, $2::inet, $3, $4, $5::inet, $6, $7, $8)
			ON CONFLICT (bucket, exporter, direction, asn, ip)
			DO UPDATE SET
				bytes = flow_ip_aggregates.bytes + EXCLUDED.bytes,
				packets = flow_ip_aggregates.packets + EXCLUDED.packets,
				flows = flow_ip_aggregates.flows + EXCLUDED.flows`,
			r.Bucket, r.Exporter, r.Direction, r.ASN, r.IP,
			r.Bytes, r.Packets, r.Flows)
	}
	br := s.pool.SendBatch(ctx, batch)
	defer br.Close()
	for range rows {
		if _, err := br.Exec(); err != nil {
			return err
		}
	}
	return nil
}

// flowWhere builds the shared time/exporter scope conditions for flow tables.
func flowWhere(f FlowFilter) ([]string, []any) {
	where := []string{"f.bucket >= $1", "f.bucket < $2"}
	args := []any{f.From, f.To}
	add := func(cond string, v any) {
		args = append(args, v)
		where = append(where, strings.ReplaceAll(cond, "?", "$"+strconv.Itoa(len(args))))
	}
	if f.CorporateID != "" {
		add("t.corporate_id = ?::uuid", f.CorporateID)
	}
	if f.TargetID != "" {
		add("t.id = ?::uuid", f.TargetID)
	}
	return where, args
}

// ListFlowASIPUsage returns download/upload volume per remote IP inside one AS,
// busiest total first, with the same exporter/target scoping as ListFlowASUsage.
func (s *DB) ListFlowASIPUsage(ctx context.Context, f FlowFilter) ([]FlowASIPUsage, error) {
	where, args := flowWhere(f)
	args = append(args, f.ASN)
	where = append(where, "f.asn = $"+strconv.Itoa(len(args)))
	args = append(args, f.Limit)
	limitArg := "$" + strconv.Itoa(len(args))

	q := `
		SELECT f.ip::text,
		       COALESCE(SUM(f.bytes) FILTER (WHERE f.direction = 'download'), 0)::bigint,
		       COALESCE(SUM(f.bytes) FILTER (WHERE f.direction = 'upload'), 0)::bigint,
		       COALESCE(SUM(f.bytes), 0)::bigint,
		       COALESCE(SUM(f.packets) FILTER (WHERE f.direction = 'download'), 0)::bigint,
		       COALESCE(SUM(f.packets) FILTER (WHERE f.direction = 'upload'), 0)::bigint,
		       COALESCE(SUM(f.flows), 0)::bigint
		FROM flow_ip_aggregates f
		LEFT JOIN targets t ON COALESCE(NULLIF(t.config->>'exporter_ip', ''), t.config->>'host') = host(f.exporter)
		WHERE ` + strings.Join(where, " AND ") + `
		GROUP BY f.ip
		ORDER BY SUM(f.bytes) DESC
		LIMIT ` + limitArg

	rows, err := s.pool.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]FlowASIPUsage, 0)
	for rows.Next() {
		var r FlowASIPUsage
		if err := rows.Scan(&r.IP, &r.DownloadBytes, &r.UploadBytes, &r.TotalBytes,
			&r.DownloadPackets, &r.UploadPackets, &r.Flows); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// ListFlowTargetIDs returns targets whose exporters produced flow aggregates at
// or after since, scoped to corporateID (empty = all). Used to default the
// NetFlow page to devices that actually report flows.
func (s *DB) ListFlowTargetIDs(ctx context.Context, corporateID string, since time.Time) ([]string, error) {
	q := `
		SELECT DISTINCT t.id::text
		FROM flow_as_aggregates f
		JOIN targets t ON COALESCE(NULLIF(t.config->>'exporter_ip', ''), t.config->>'host') = host(f.exporter)
		WHERE f.bucket >= $1`
	args := []any{since}
	if corporateID != "" {
		q += " AND t.corporate_id = $2::uuid"
		args = append(args, corporateID)
	}
	rows, err := s.pool.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]string, 0)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// FlowSummary is overall traffic for the filtered window, across all AS.
type FlowSummary struct {
	DownloadBytes   int64   `json:"download_bytes"`
	UploadBytes     int64   `json:"upload_bytes"`
	TotalBytes      int64   `json:"total_bytes"`
	DownloadMbps    float64 `json:"download_mbps"`
	UploadMbps      float64 `json:"upload_mbps"`
	DownloadP95Mbps float64 `json:"download_p95_mbps"`
	UploadP95Mbps   float64 `json:"upload_p95_mbps"`
}

// FlowSummary aggregates per-minute totals in [from,to) with the same scope
// as ListFlowASUsage, so p95 is over the whole link rather than summed per AS.
func (s *DB) FlowSummary(ctx context.Context, f FlowFilter) (FlowSummary, error) {
	where, args := flowWhere(f)
	q := `
		WITH per_min AS (
			SELECT f.bucket, f.direction, SUM(f.bytes) AS bytes
			FROM flow_as_aggregates f
			LEFT JOIN targets t ON COALESCE(NULLIF(t.config->>'exporter_ip', ''), t.config->>'host') = host(f.exporter)
			WHERE ` + strings.Join(where, " AND ") + `
			GROUP BY f.bucket, f.direction
		)
		SELECT
			COALESCE(SUM(bytes) FILTER (WHERE direction = 'download'), 0)::bigint,
			COALESCE(SUM(bytes) FILTER (WHERE direction = 'upload'), 0)::bigint,
			COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY bytes * 8.0 / 60 / 1e6)
				FILTER (WHERE direction = 'download'), 0)::float8,
			COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY bytes * 8.0 / 60 / 1e6)
				FILTER (WHERE direction = 'upload'), 0)::float8
		FROM per_min`
	var out FlowSummary
	if err := s.pool.QueryRow(ctx, q, args...).Scan(
		&out.DownloadBytes, &out.UploadBytes,
		&out.DownloadP95Mbps, &out.UploadP95Mbps,
	); err != nil {
		return FlowSummary{}, err
	}
	out.TotalBytes = out.DownloadBytes + out.UploadBytes
	if windowSeconds := f.To.Sub(f.From).Seconds(); windowSeconds > 0 {
		out.DownloadMbps = float64(out.DownloadBytes) * 8 / windowSeconds / 1e6
		out.UploadMbps = float64(out.UploadBytes) * 8 / windowSeconds / 1e6
	}
	return out, nil
}
