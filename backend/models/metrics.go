package models

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// latestWindow bounds LatestMetrics to recent rows. The UI calls it every 10s
// from three pages, so it must not grow with total history: a series silent
// longer than this is reported absent (status "unknown") instead of forcing a
// scan over every row ever written.
//
// DISTINCT ON (target_id, metric, labels) cannot use an index for the dedupe
// (jsonb has no cheap ordering), so cost is linear in rows-in-window, not in
// series count. Measured on 9 targets at a 60s poll: 15m = 23ms, 30m = 50ms,
// 2h = 242ms. Every target polls at 60s, so 15m still leaves a 15x margin
// before a live series could look silent — and a target that died 20 minutes
// ago now correctly reports "unknown" instead of echoing its last value.
const latestWindow = "15 minutes"

func (s *DB) InsertMetrics(ctx context.Context, metrics []Metric) error {
	if len(metrics) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	for _, m := range metrics {
		labels := m.Labels
		if labels == nil {
			labels = map[string]any{}
		}
		lb, err := json.Marshal(labels)
		if err != nil {
			return err
		}
		ts := m.TS
		if ts.IsZero() {
			ts = time.Now()
		}
		batch.Queue(`INSERT INTO metrics (target_id, metric, value, labels, ts) VALUES ($1,$2,$3,$4,$5)`,
			m.TargetID, m.Metric, m.Value, lb, ts)
	}
	br := s.pool.SendBatch(ctx, batch)
	for range metrics {
		if _, err := br.Exec(); err != nil {
			br.Close()
			return err
		}
	}
	return br.Close()
}

// DeleteInterfaceMetrics removes every metric row of a target whose labels
// carry one of the given ifIndexes. Returns the number of rows deleted.
//
// The continuous aggregate is purged too. Its materialization is a real table, so
// deleting raw rows leaves the aggregate untouched and a long-range chart keeps
// drawing an interface that was removed from the device. The refresh window is
// only one day wide, so an orphan older than that is never rewritten away — it
// just sits there, wrong, with no error anywhere.
func (s *DB) DeleteInterfaceMetrics(ctx context.Context, targetID string, ifIndexes []string) (int64, error) {
	if len(ifIndexes) == 0 {
		return 0, nil
	}
	tag, err := s.pool.Exec(ctx,
		`DELETE FROM metrics WHERE target_id = $1 AND labels->>'ifIndex' = ANY($2)`,
		targetID, ifIndexes)
	if err != nil {
		return 0, err
	}
	if err := s.deleteCaggSeries(ctx, targetID, ifIndexes); err != nil {
		// The raw rows are already gone; reporting the failure is enough, and the
		// caller already logs and warns. Never undo the raw delete for this.
		return tag.RowsAffected(), err
	}
	return tag.RowsAffected(), nil
}

// deleteCaggSeries purges the aggregate rows of the given series ids.
//
// A no-op on plain Postgres and on any install without the aggregate: the lookup
// returns no table, so the delete is skipped instead of failing every interface
// removal.
func (s *DB) deleteCaggSeries(ctx context.Context, targetID string, seriesIDs []string) error {
	var mat string
	err := s.pool.QueryRow(ctx,
		`SELECT materialization_hypertable_schema || '.' || materialization_hypertable_name
		   FROM timescaledb_information.continuous_aggregates
		  WHERE view_name = 'metrics_5m'`).Scan(&mat)
	if err != nil {
		// Undefined table (plain Postgres) or no such view: nothing to purge.
		return nil
	}
	ident := pgx.Identifier{}
	for _, part := range strings.SplitN(mat, ".", 2) {
		ident = append(ident, part)
	}
	_, err = s.pool.Exec(ctx, fmt.Sprintf(deleteCaggSeriesSQL, ident.Sanitize()), targetID, seriesIDs)
	return err
}

type MetricFilter struct {
	TargetID string
	Metric   string
	// CorporateID scopes the query to one corporate's targets (client role).
	// Empty means no scope (global roles).
	CorporateID   string
	From          time.Time
	To            time.Time
	Limit         int
	BucketSeconds int
}

// maxPointsPerSeries is the number of buckets a ranged query may return per
// series. Raw points would be 8640 per series at 24h on a 10s scrape, so the
// window is bucketed down instead of truncated (truncating silently showed less
// time than the label claimed).
const maxPointsPerSeries = 2000

// A ranged query must always carry a window: without one the plan cannot prune
// chunks/index ranges and the caller pays for full history. Default matches the
// shortest graph range; the cap keeps a bad caller from scanning months.
const (
	defaultRange = time.Hour
	// rawMaxRange is the ceiling when no aggregate layer is enabled: the plan's
	// step 10 says explicitly not to raise the ceiling until the hourly layer has
	// proved itself, and an unset flag must reproduce the old behaviour exactly.
	rawMaxRange = 30 * 24 * time.Hour
	// caggMaxRange is the ceiling once the hourly layer answers long ranges. A
	// year at 1h buckets is 8,760 points per series, and the point budget trims
	// that to 2,000 buckets of ~4.4h, which is a legible line.
	caggMaxRange = 365 * 24 * time.Hour
)

// maxRange is the ceiling this install enforces. It follows the hourly flag
// instead of being a constant so raising the ceiling and having the data to serve
// it are the same decision — a 365-day range served from raw would be a full
// history scan behind a graph that used to be capped at 30 days.
func maxRange() time.Duration {
	if caggHourlyMinSpan() > 0 {
		return caggMaxRange
	}
	return rawMaxRange
}

// window defaults and caps the query window. Shared by the query builder and
// the controller so the advertised effective bucket matches the real bucket.
func (f MetricFilter) window() (from, to time.Time) {
	to = f.To
	if to.IsZero() {
		to = time.Now()
	}
	from = f.From
	if from.IsZero() {
		from = to.Add(-defaultRange)
	}
	if limit := maxRange(); to.Sub(from) > limit {
		from = to.Add(-limit)
	}
	return from, to
}

// EffectiveBucketSeconds is the bucket the query will actually use. The
// controller advertises it so the UI can show a clamped interval instead of
// pretending a finer bucket than the point budget allows.
func (f MetricFilter) EffectiveBucketSeconds() int64 {
	from, to := f.window()
	if src, b := pickCaggSource(f); src != sourceRaw {
		return b
	}
	return effectiveBucket(from, to, f.BucketSeconds)
}

// Window exposes the defaulted/capped range so a report can print the same
// span the query actually ran over.
func (f MetricFilter) Window() (time.Time, time.Time) { return f.window() }

// effectiveBucket never returns more than maxPointsPerSeries points/range.
// A request without bucket_seconds gets the automatic bucket (see
// autoBucketFor); an explicit one is honoured but never allowed below the
// auto value, because a finer bucket than the range can carry only inflates the
// response. Buckets under 10 minutes snap up to whole minutes so labels read as
// 1m/5m instead of 2s/11s.
func effectiveBucket(from, to time.Time, requested int) int64 {
	auto := autoBucketFor(to.Sub(from))
	if requested <= 0 {
		return auto
	}
	if int64(requested) > auto {
		return int64(requested)
	}
	return auto
}

// autoBucketFor is the bucket the API uses when the client asks for none, and
// the floor for every explicit request. Graphs are served at 5-minute
// resolution at minimum: targets poll every 5 minutes, so a finer bucket only
// splits one sample across empty buckets. Coarser buckets still scale with the
// range to stay under maxPointsPerSeries.
func autoBucketFor(span time.Duration) int64 {
	bucket := int64(1)
	if span > 0 {
		bucket = int64(math.Ceil(span.Seconds() / maxPointsPerSeries))
		if bucket < 1 {
			bucket = 1
		}
	}
	if bucket < 600 {
		bucket = ((bucket + 59) / 60) * 60
	}
	if bucket < 300 {
		bucket = 300
	}
	return bucket
}

// Availability interval: a sample's 0/1 state holds until the next sample but
// never longer than 2x the target's current interval. Beyond that the gap is
// unknown, because a poll that never wrote a row cannot be distinguished from
// an outage. After the last sample the rest of the range is unknown too.
//
// Target interval history is not stored, so target.IntervalSeconds is only a
// heuristic: if the cadence changed, a gap may be misclassified. Callers must
// treat unknown as "not observed", never as up or down.
const (
	defaultAvailabilityInterval = PollIntervalSeconds * time.Second
	availabilityGapFactor       = 2
)

// minOutageDuration is the shortest down run that counts as an outage. The
// poller retries a lost round once, but a blip can still land two down samples
// in a row; on a 1-minute cadence a 1-4 minute dip is flapping, not downtime.
// Anything shorter is reclassified as up so it never reaches the summary, the
// day grid, or the outage list. Exactly 5 minutes counts as an outage.
const minOutageDuration = 5 * time.Minute

// AvailabilitySummary is device-time: durations add up across devices, so the
// aggregate is "seconds of one device being up/down", not an average of percents.
type AvailabilitySummary struct {
	UpSeconds           int64 `json:"up_seconds"`
	DownSeconds         int64 `json:"down_seconds"`
	ExcludedDownSeconds int64 `json:"excluded_down_seconds"`
	// UnknownSeconds is internal-only (the incident PDF's "Tidak Teramati");
	// the API carries just up/down so the UI never prints a data gap.
	UnknownSeconds  int64    `json:"-"`
	ObservedSeconds int64    `json:"observed_seconds"`
	CoveragePct     float64  `json:"coverage_pct"`
	DowntimePct     *float64 `json:"downtime_pct"`
	// UptimePct is the headline number the UI prints; kept here so the client
	// never inverts a percentage itself.
	UptimePct *float64 `json:"uptime_pct"`
}

// AvailabilitySegment is one down/unknown span inside [from,to). Up spans are
// only summed into the summary so the list grows with status transitions, not
// with the number of samples.
//
// IncidentID/RFO/Ongoing are filled by the service layer from operator-recorded
// incidents overlapping the span, so the UI never joins them client-side.
type AvailabilitySegment struct {
	Status string `json:"status"`
	// Date is the local calendar day the span starts in the report's zone, so
	// the UI groups outages without re-deriving dates from timestamps.
	Date            string    `json:"date"`
	Start           time.Time `json:"start"`
	End             time.Time `json:"end"`
	DurationSeconds int64     `json:"duration_seconds"`
	IncidentID      *string   `json:"incident_id"`
	RFO             string    `json:"rfo"`
	SoF             string    `json:"sof,omitempty"`
	SLACounted      bool      `json:"sla_counted"`
	Ongoing         bool      `json:"ongoing"`
}

// AvailabilityDay is one local calendar day of a device's range, bucketed
// server-side in the zone the client asked for. Status is the daily verdict:
// "unknown" (nothing observed), "up" (no down), "degraded" (some down, <= 5%),
// or "down". The UI renders it as a cell without recomputing anything.
type AvailabilityDay struct {
	Date                string `json:"date"`
	UpSeconds           int64  `json:"up_seconds"`
	DownSeconds         int64  `json:"down_seconds"`
	ExcludedDownSeconds int64  `json:"excluded_down_seconds"`
	// UnknownSeconds never leaves the server; a gap reads as null uptime_pct.
	UnknownSeconds int64    `json:"-"`
	CoveragePct    float64  `json:"coverage_pct"`
	UptimePct      *float64 `json:"uptime_pct"`
	Status         string   `json:"status"`
	DownEvents     int      `json:"down_events"`
}

// TargetAvailability is one device's status breakdown over the range plus the
// metadata the UI needs to render it without a second target fetch.
type TargetAvailability struct {
	TargetID string                `json:"target_id"`
	Name     string                `json:"name"`
	Host     string                `json:"host"`
	Kind     string                `json:"kind"`
	Segments []AvailabilitySegment `json:"segments"`
	Days     []AvailabilityDay     `json:"days"`
	// CurrentStatus is the status of the final span at `to` ("up"/"down"/
	// "unknown"); CurrentSince starts the trailing run of that status.
	CurrentStatus  string     `json:"current_status"`
	CurrentSince   *time.Time `json:"current_since"`
	CurrentSeconds int64      `json:"current_seconds"`
	AvailabilitySummary
}

// AvailabilityReport is the full range response. RangeSeconds is wall-clock
// range length; summary coverage divides observed device-time by
// RangeSeconds * len(Devices). Timezone is the IANA zone the days were bucketed
// in, echoed so the client can label the axis without guessing.
type AvailabilityReport struct {
	From         time.Time            `json:"from"`
	To           time.Time            `json:"to"`
	Timezone     string               `json:"timezone"`
	RangeSeconds int64                `json:"range_seconds"`
	Days         []string             `json:"days"`
	Devices      []TargetAvailability `json:"devices"`
	Total        AvailabilitySummary  `json:"total"`
	SLAPolicy    *SLASettings         `json:"sla_policy,omitempty"`
}

type upSample struct {
	ts time.Time
	up bool
}

// Availability segments icmp.up samples over [from,to) for every target in
// scope, including targets with no samples (full unknown). corporateID scopes
// both the target list and the metric rows, so metadata cannot leak across
// corporates. The caller already validates/caps the range.
func (s *DB) Availability(ctx context.Context, corporateID string, from, to time.Time) (AvailabilityReport, error) {
	return s.AvailabilityIn(ctx, corporateID, from, to, time.UTC)
}

// AvailabilityIn is Availability with day buckets computed in loc. The caller
// resolves the client's zone (empty falls back to UTC) so daily cells split at
// local midnight, matching what the UI labels them as.
func (s *DB) AvailabilityIn(ctx context.Context, corporateID string, from, to time.Time, loc *time.Location) (AvailabilityReport, error) {
	report := AvailabilityReport{From: from.UTC(), To: to.UTC()}
	if loc == nil {
		loc = time.UTC
	}
	report.Timezone = loc.String()
	if !to.After(from) {
		return report, nil
	}
	report.RangeSeconds = int64(to.Sub(from) / time.Second)
	report.Devices = make([]TargetAvailability, 0)
	report.Days = localDaysReport(from, to, loc)

	targets, err := s.listTargets(ctx, corporateID)
	if err != nil {
		return report, err
	}
	if len(targets) == 0 {
		return report, nil
	}

	query, scoped := availabilitySamplesQuery(corporateID)
	args := []any{from, to}
	if scoped {
		args = append(args, corporateID)
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return report, err
	}
	defer rows.Close()

	byTarget := make(map[string][]upSample)
	for rows.Next() {
		var id string
		var ts time.Time
		var value float64
		if err := rows.Scan(&id, &ts, &value); err != nil {
			return report, err
		}
		byTarget[id] = append(byTarget[id], upSample{ts: ts, up: value >= 0.5})
	}
	if err := rows.Err(); err != nil {
		return report, err
	}

	for _, t := range targets {
		dev := targetAvailabilityIn(t, byTarget[t.ID], from, to, report.RangeSeconds, loc)
		report.Devices = append(report.Devices, dev)
		report.Total.UpSeconds += dev.UpSeconds
		report.Total.DownSeconds += dev.DownSeconds
		report.Total.UnknownSeconds += dev.UnknownSeconds
		report.Total.ObservedSeconds += dev.ObservedSeconds
	}
	devTotal := report.RangeSeconds * int64(len(report.Devices))
	report.Total.CoveragePct = percent(report.Total.ObservedSeconds, devTotal)
	report.Total.DowntimePct = downtimePercent(report.Total.UpSeconds, report.Total.DownSeconds)
	report.Total.UptimePct = uptimePercent(report.Total.UpSeconds, report.Total.DownSeconds)
	return report, nil
}

// TargetAvailability measures a single target over [from,to) for RFO reports,
// so one incident's downtime does not include other devices. corporateID scopes
// the sample query and returns ErrNotFound when the target is another
// corporate's. An out-of-range/invalid window returns a zero summary.
func (s *DB) TargetAvailability(ctx context.Context, corporateID, targetID string, from, to time.Time) (TargetAvailability, error) {
	t, err := s.GetTarget(ctx, targetID)
	if err != nil {
		return TargetAvailability{}, err
	}
	if corporateID != "" && (t.CorporateID == nil || *t.CorporateID != corporateID) {
		return TargetAvailability{}, ErrNotFound
	}
	if !to.After(from) {
		return TargetAvailability{TargetID: t.ID, Name: t.Name, Host: targetHost(t), Kind: string(t.Kind)}, nil
	}

	query, scoped := availabilitySamplesQueryForTarget(targetID, corporateID)
	args := []any{from, to, targetID}
	if scoped {
		args = append(args, corporateID)
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return TargetAvailability{}, err
	}
	defer rows.Close()

	var samples []upSample
	for rows.Next() {
		var id string
		var ts time.Time
		var value float64
		if err := rows.Scan(&id, &ts, &value); err != nil {
			return TargetAvailability{}, err
		}
		samples = append(samples, upSample{ts: ts, up: value >= 0.5})
	}
	if err := rows.Err(); err != nil {
		return TargetAvailability{}, err
	}

	rangeSeconds := int64(to.Sub(from) / time.Second)
	return targetAvailability(t, samples, from, to, rangeSeconds), nil
}

// targetAvailability builds one device's breakdown from its (normalized)
// samples. Shared by the report loop and the single-target RFO path so both
// apply the same unknown/down rules.
func targetAvailability(t Target, raw []upSample, from, to time.Time, rangeSeconds int64) TargetAvailability {
	return targetAvailabilityIn(t, raw, from, to, rangeSeconds, time.UTC)
}

// targetAvailabilityIn builds the device row and its day cells in loc. Days
// are cut from the same spans as the summary, so a cell can never disagree
// with the totals above it.
func targetAvailabilityIn(t Target, raw []upSample, from, to time.Time, rangeSeconds int64, loc *time.Location) TargetAvailability {
	if loc == nil {
		loc = time.UTC
	}

	// A device cannot be up/down before it exists. Clamp the range start to
	// created_at so the leading gap before the device was polled is not
	// charged to it as uptime (walkStatus backfills a leading up gap).
	if !t.CreatedAt.IsZero() && t.CreatedAt.After(from) {
		from = t.CreatedAt
		if rangeSeconds > 0 {
			rangeSeconds = int64(to.Sub(from) / time.Second)
		}
	}

	samples := normalizeSamples(raw)
	spans := walkStatus(samples, from, to, availabilityInterval(t))
	var up, down time.Duration
	for _, span := range spans {
		switch span.status {
		case "up":
			up += span.end.Sub(span.start)
		case "down":
			down += span.end.Sub(span.start)
		}
	}
	upSec := int64(up / time.Second)
	downSec := int64(down / time.Second)
	observed := upSec + downSec
	unknown := rangeSeconds - observed
	if unknown < 0 {
		unknown = 0
	}
	current, since, currentSecs := currentStatus(spans)
	return TargetAvailability{
		TargetID:       t.ID,
		Name:           t.Name,
		Host:           targetHost(t),
		Kind:           string(t.Kind),
		Segments:       availabilitySegments(spans, to, loc),
		Days:           dailyAvailability(spans, from, to, loc),
		CurrentStatus:  current,
		CurrentSince:   since,
		CurrentSeconds: currentSecs,
		AvailabilitySummary: AvailabilitySummary{
			UpSeconds:       upSec,
			DownSeconds:     downSec,
			UnknownSeconds:  unknown,
			ObservedSeconds: observed,
			CoveragePct:     percent(observed, rangeSeconds),
			DowntimePct:     downtimePercent(upSec, downSec),
			UptimePct:       uptimePercent(upSec, downSec),
		},
	}
}

// dailyAvailability cuts spans into local-midnight day buckets in loc. Every
// calendar day that intersects [from,to) gets a cell, including today's
// partial one, so the grid always has rangeDays entries.
func dailyAvailability(spans []statusSpan, from, to time.Time, loc *time.Location) []AvailabilityDay {
	if !to.After(from) {
		return []AvailabilityDay{}
	}
	start := startOfLocalDay(from, loc)
	type acc struct {
		up, down, unknown time.Duration
		events            int
	}
	byDay := make(map[string]*acc)
	key := func(ts time.Time) string { return ts.In(loc).Format("2006-01-02") }

	for _, span := range spans {
		cursor := span.start
		for cursor.Before(span.end) {
			nextDay := startOfLocalDay(cursor, loc).AddDate(0, 0, 1)
			chunkEnd := span.end
			if nextDay.Before(chunkEnd) {
				chunkEnd = nextDay
			}
			k := key(cursor)
			a := byDay[k]
			if a == nil {
				a = &acc{}
				byDay[k] = a
			}
			d := chunkEnd.Sub(cursor)
			switch span.status {
			case "up":
				a.up += d
			case "down":
				a.down += d
			default:
				a.unknown += d
			}
			cursor = chunkEnd
		}
		if span.status == "down" {
			if a := byDay[key(span.start)]; a != nil {
				a.events++
			}
		}
	}

	out := make([]AvailabilityDay, 0, 30)
	for day := start; day.Before(to); day = day.AddDate(0, 0, 1) {
		k := day.Format("2006-01-02")
		a := byDay[k]
		if a == nil {
			a = &acc{}
		}
		// Cell length is the visible part of that day inside the range, so a
		// partial first/last day is scored on the time actually observed.
		cellFrom, cellTo := day, day.AddDate(0, 0, 1)
		if cellFrom.Before(from) {
			cellFrom = from
		}
		if cellTo.After(to) {
			cellTo = to
		}
		dayLen := int64(cellTo.Sub(cellFrom) / time.Second)
		upSec := int64(a.up / time.Second)
		downSec := int64(a.down / time.Second)
		unkSec := max64(dayLen-upSec-downSec, 0)
		coverage := float64(percent(upSec+downSec, dayLen))
		uptime := uptimePercent(upSec, downSec)
		// A dilute day's percentage is misleading (100% of 28% observed), so it
		// is reported as unobserved rather than printed next to a gap cell.
		if coverage < minDayCoverage {
			uptime = nil
		}
		out = append(out, AvailabilityDay{
			Date:           k,
			UpSeconds:      upSec,
			DownSeconds:    downSec,
			UnknownSeconds: unkSec,
			CoveragePct:    coverage,
			UptimePct:      uptime,
			Status:         dayStatus(upSec, downSec, unkSec, dayLen),
			DownEvents:     a.events,
		})
	}
	return out
}

// dayStatus collapses a day into the colour the grid cell shows. Unknown wins
// only when nothing else was observed at all; otherwise a little down keeps
// the day visible as degraded instead of hiding it behind a data gap.
// minDayCoverage is the share of a day that must be observed before the cell
// claims a status. Below it the day is "unknown": a green cell for a day that
// is 70% data gap would hide exactly the gap the strip exists to show.
const minDayCoverage = 50

func dayStatus(upSec, downSec, unkSec, dayLen int64) string {
	observed := upSec + downSec
	if observed == 0 || dayLen <= 0 {
		return "unknown"
	}
	if observed*100 < dayLen*minDayCoverage {
		return "unknown"
	}
	if downSec > 0 {
		if pct := float64(downSec) / float64(observed) * 100; pct > 5 {
			return "down"
		}
		return "degraded"
	}
	return "up"
}

// uptimePercent is the complement of downtimePercent; null when unobserved.
func uptimePercent(upSec, downSec int64) *float64 {
	downtime := downtimePercent(upSec, downSec)
	if downtime == nil {
		return nil
	}
	uptime := 100 - *downtime
	return &uptime
}

// ApplySLAPolicy adjusts each device's summary, day buckets, and the report
// total using policy and each down segment's annotated SoF. Excluded downtime
// remains inside ObservedSeconds so non-SLA faults do not shrink the
// denominator or penalize uptime.
func ApplySLAPolicy(report *AvailabilityReport, policy SLASettings, loc *time.Location) {
	if loc == nil {
		loc = time.UTC
	}
	p := policy
	report.SLAPolicy = &p
	report.Total = AvailabilitySummary{}

	for i := range report.Devices {
		dev := &report.Devices[i]
		excludedByDay := make(map[string]time.Duration)
		var excludedTotal int64

		for j := range dev.Segments {
			seg := &dev.Segments[j]
			if seg.Status != "down" {
				continue
			}
			seg.SLACounted = policy.CountsSoF(seg.SoF)
			if seg.SLACounted {
				continue
			}
			excludedTotal += seg.DurationSeconds
			cursor := seg.Start
			for cursor.Before(seg.End) {
				nextDay := startOfLocalDay(cursor, loc).AddDate(0, 0, 1)
				chunkEnd := seg.End
				if nextDay.Before(chunkEnd) {
					chunkEnd = nextDay
				}
				k := cursor.In(loc).Format("2006-01-02")
				excludedByDay[k] += chunkEnd.Sub(cursor)
				cursor = chunkEnd
			}
		}

		if excludedTotal > 0 {
			move := excludedTotal
			if move > dev.DownSeconds {
				move = dev.DownSeconds
			}
			dev.DownSeconds -= move
			dev.ExcludedDownSeconds += move
			dev.DowntimePct = downtimePercent(dev.ObservedSeconds-dev.DownSeconds, dev.DownSeconds)
			dev.UptimePct = uptimePercent(dev.ObservedSeconds-dev.DownSeconds, dev.DownSeconds)

			for d := range dev.Days {
				day := &dev.Days[d]
				dur := excludedByDay[day.Date]
				if dur <= 0 {
					continue
				}
				dayMove := int64(dur / time.Second)
				if dayMove > day.DownSeconds {
					dayMove = day.DownSeconds
				}
				if dayMove <= 0 {
					continue
				}
				origDown := day.DownSeconds
				day.DownSeconds -= dayMove
				day.ExcludedDownSeconds += dayMove
				dayLen := day.UpSeconds + origDown + day.UnknownSeconds
				day.Status = dayStatus(day.UpSeconds+day.ExcludedDownSeconds, day.DownSeconds, day.UnknownSeconds, dayLen)
				if day.CoveragePct >= minDayCoverage {
					day.UptimePct = uptimePercent(day.UpSeconds+day.ExcludedDownSeconds, day.DownSeconds)
				}
			}
		}

		report.Total.UpSeconds += dev.UpSeconds
		report.Total.DownSeconds += dev.DownSeconds
		report.Total.ExcludedDownSeconds += dev.ExcludedDownSeconds
		report.Total.UnknownSeconds += dev.UnknownSeconds
		report.Total.ObservedSeconds += dev.ObservedSeconds
	}

	devTotal := report.RangeSeconds * int64(len(report.Devices))
	report.Total.CoveragePct = percent(report.Total.ObservedSeconds, devTotal)
	report.Total.DowntimePct = downtimePercent(report.Total.ObservedSeconds-report.Total.DownSeconds, report.Total.DownSeconds)
	report.Total.UptimePct = uptimePercent(report.Total.ObservedSeconds-report.Total.DownSeconds, report.Total.DownSeconds)
}

func max64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

// startOfLocalDay returns loc's midnight at or before ts.
func startOfLocalDay(ts time.Time, loc *time.Location) time.Time {
	local := ts.In(loc)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
}

// localDaysReport lists every local date intersecting [from,to), oldest first.
func localDaysReport(from, to time.Time, loc *time.Location) []string {
	out := make([]string, 0, 30)
	for day := startOfLocalDay(from, loc); day.Before(to); day = day.AddDate(0, 0, 1) {
		out = append(out, day.Format("2006-01-02"))
	}
	return out
}

// currentStatus reports the trailing span's status and the start of its run.
// Spans that merely touch (up→up after a merge) are already merged, so the
// since timestamp is where the last transition happened.
func currentStatus(spans []statusSpan) (string, *time.Time, int64) {
	if len(spans) == 0 {
		return "unknown", nil, 0
	}
	last := spans[len(spans)-1]
	start := last.start
	for i := len(spans) - 2; i >= 0; i-- {
		if spans[i].status != last.status || !spans[i].end.Equal(start) {
			break
		}
		start = spans[i].start
	}
	since := start.UTC()
	return last.status, &since, int64(last.end.Sub(start) / time.Second)
}

// availabilitySamplesQuery fetches one sample before `from` per target (to
// establish the initial state at the range boundary) plus every in-range sample.
// The union is ordered per target so the Go segmenter sees a timeline. $1/$2 are
// from/to, $3 is corporateID when scoped.
func availabilitySamplesQuery(corporateID string) (string, bool) {
	scope := ""
	scoped := corporateID != ""
	if scoped {
		scope = "\n\t\t\t  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $3::uuid)"
	}
	return fmt.Sprintf(`
		SELECT target_id, ts, value FROM (
			SELECT DISTINCT ON (target_id) target_id, ts, value
			FROM metrics
			WHERE metric = 'icmp.up'
			  AND ts < $1::timestamptz%s
			ORDER BY target_id, ts DESC
		) prior
		UNION ALL
		SELECT target_id, ts, value
		FROM metrics
		WHERE metric = 'icmp.up'
		  AND ts >= $1::timestamptz AND ts < $2::timestamptz%s
		ORDER BY target_id, ts`, scope, scope), scoped
}

// availabilitySamplesQueryForTarget is the single-target variant used by RFO
// reports. $1/$2 are from/to, $3 is the target id, and the corporate scope is
// $4 when set. It avoids scanning every corporate's samples for one device.
func availabilitySamplesQueryForTarget(targetID, corporateID string) (string, bool) {
	scope := ""
	scoped := corporateID != ""
	if scoped {
		scope = "\n\t\t\t  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $4::uuid)"
	}
	return fmt.Sprintf(`
		SELECT target_id, ts, value FROM (
			SELECT DISTINCT ON (target_id) target_id, ts, value
			FROM metrics
			WHERE metric = 'icmp.up'
			  AND target_id = $3::uuid
			  AND ts < $1::timestamptz%s
			ORDER BY target_id, ts DESC
		) prior
		UNION ALL
		SELECT target_id, ts, value
		FROM metrics
		WHERE metric = 'icmp.up'
		  AND target_id = $3::uuid
		  AND ts >= $1::timestamptz AND ts < $2::timestamptz%s
		ORDER BY target_id, ts`, scope, scope), scoped
}

// normalizeSamples sorts by time and drops duplicate timestamps (keeping the
// last value), so the segmenter can assume a strictly increasing timeline.
func normalizeSamples(samples []upSample) []upSample {
	if len(samples) < 2 {
		return samples
	}
	sort.SliceStable(samples, func(i, j int) bool { return samples[i].ts.Before(samples[j].ts) })
	out := samples[:1]
	for _, s := range samples[1:] {
		if s.ts.Equal(out[len(out)-1].ts) {
			out[len(out)-1] = s
			continue
		}
		out = append(out, s)
	}
	return out
}

// statusSpan is one contiguous up/down/unknown span produced by walking the
// sample timeline. The walker is the single source of both the summary
// durations and the exposed down/unknown segments, so they cannot disagree.
type statusSpan struct {
	status string
	start  time.Time
	end    time.Time
}

// availabilityGapFactor caps a single sample's claimed duration at twice its
// polling cadence.
//
// maxCadenceFactor bounds how much coarser than the configured interval a
// sample's own spacing may be before it stops counting as cadence at all.
//
// minRepeatedCadence is how many times a gap must occur before it is accepted
// as a cadence: a real hole in the data is a one-off, a cadence repeats.
const (
	maxCadenceFactor   = 10
	minRepeatedCadence = 3
)

// cadenceSet counts the gap between consecutive samples, bucketed to the
// second (polling jitter is sub-second, exact nanoseconds never repeat).
//
// Target interval history is not stored, so a range that spans a cadence change
// is judged entirely by the current interval: migration 00020 rewrote every
// target from 300s to 60s, and every legacy sample then capped at 2x60s, which
// collapsed fully-observed days to "unknown" (AJN ALALAK / AJN ANJIR measured
// 40% coverage for 01-07 Dec 2026). Counting the gaps lets the walker use the
// cadence the samples were actually written at, per pair, without turning a
// real outage into uptime.
func cadenceSet(samples []upSample, interval time.Duration) map[time.Duration]int {
	set := make(map[time.Duration]int, 4)
	if interval <= 0 {
		return set
	}
	ceiling := maxCadenceFactor * interval
	for i := 1; i < len(samples); i++ {
		if d := samples[i].ts.Sub(samples[i-1].ts); d > 0 && d <= ceiling {
			set[d.Round(time.Second)]++
		}
	}
	return set
}

// sampleGap is how long sample i may claim: availabilityGapFactor times the
// cadence it was written at, taking the coarser of its two neighbours when that
// gap is a repeating cadence. Never below 2x the configured interval.
func sampleGap(samples []upSample, i int, interval time.Duration, cadences map[time.Duration]int, fallback time.Duration) time.Duration {
	best := interval
	take := func(d time.Duration) {
		d = d.Round(time.Second)
		if d > best && cadences[d] >= minRepeatedCadence {
			best = d
		}
	}
	if i > 0 {
		take(samples[i].ts.Sub(samples[i-1].ts))
	}
	if i+1 < len(samples) {
		take(samples[i+1].ts.Sub(samples[i].ts))
	}
	if best <= 0 {
		return fallback
	}
	return time.Duration(availabilityGapFactor) * best
}

// walkStatus walks the sample timeline and returns spans that exactly tile
// [from,to). Every part not covered by a sample within 2x interval is unknown.
func walkStatus(samples []upSample, from, to time.Time, interval time.Duration) []statusSpan {
	if !to.After(from) {
		return nil
	}
	if interval <= 0 {
		interval = defaultAvailabilityInterval
	}
	cadences := cadenceSet(samples, interval)
	fallbackGap := time.Duration(availabilityGapFactor) * interval
	var spans []statusSpan
	cursor := from
	for i, s := range samples {
		start := s.ts
		if start.Before(from) {
			start = from
		}
		// No sample exists before the range and the first observation is up:
		// attribute the leading gap to up instead of unknown. A device that is
		// healthy now should read as 100% for the day, not lose its bar to the
		// minutes before polling/data started. Only backfill up — never invent
		// downtime for an unobserved leading window.
		if i == 0 && s.up {
			start = from
		}
		if !start.Before(to) {
			break
		}
		end := s.ts.Add(sampleGap(samples, i, interval, cadences, fallbackGap))
		if end.After(to) {
			end = to
		}
		if i+1 < len(samples) {
			if next := samples[i+1].ts; next.Before(end) {
				end = next
			}
		} else if s.up {
			// Last observation is up and nothing follows: extend to the range end
			// so a device that is healthy now reads as 100% instead of losing its
			// bar to the lag since the final poll. Never extend down this way —
			// a silent device must stay capped at 2x and then unknown.
			end = to
		}
		if start.Before(cursor) {
			start = cursor
		}
		// Anything between the previous span and this sample's start is a gap
		// longer than 2x interval: unobserved, so unknown.
		if start.After(cursor) {
			spans = append(spans, statusSpan{status: "unknown", start: cursor, end: start})
		}
		if !end.After(start) {
			continue
		}
		status := "down"
		if s.up {
			status = "up"
		}
		spans = append(spans, statusSpan{status: status, start: start, end: end})
		cursor = end
	}
	if cursor.Before(to) {
		spans = append(spans, statusSpan{status: "unknown", start: cursor, end: to})
	}
	return suppressFlaps(spans)
}

// suppressFlaps reclassifies a down span shorter than minOutageDuration as up
// and coalesces the neighbours back together. This is the single place the
// threshold applies, so the summary, the day grid, and the outage list cannot
// disagree about whether a blip happened.
func suppressFlaps(spans []statusSpan) []statusSpan {
	out := make([]statusSpan, 0, len(spans))
	for _, s := range spans {
		if n := len(out); n > 0 && out[n-1].status == s.status && out[n-1].end.Equal(s.start) {
			out[n-1].end = s.end
			continue
		}
		out = append(out, s)
	}
	// A down run shorter than the throttle is a blip, not an outage. The
	// threshold must be applied to the coalesced run: a 4h outage sampled per
	// minute is 240 sub-threshold spans, not 240 blips.
	for i := range out {
		if out[i].status == "down" && out[i].end.Sub(out[i].start) < minOutageDuration {
			out[i].status = "up"
		}
	}
	for i := range out {
		if i > 0 && out[i].status == "up" && out[i-1].status == "up" && out[i-1].end.Equal(out[i].start) {
			out[i-1].end = out[i].end
			out[i].status = ""
		}
	}
	compact := out[:0]
	for _, s := range out {
		if s.status == "" {
			continue
		}
		compact = append(compact, s)
	}
	return compact
}

// availabilitySegments exposes only the down spans the UI lists, merging
// adjacent ones. Up and unknown spans stay in the summary/days only — a data
// gap is not an outage, so it never reaches the outage list.
// `to` marks the span that is still open at the range edge so the UI can say
// "ongoing" instead of inventing a recovery.
func availabilitySegments(spans []statusSpan, to time.Time, loc *time.Location) []AvailabilitySegment {
	if loc == nil {
		loc = time.UTC
	}
	out := make([]AvailabilitySegment, 0)
	for _, span := range spans {
		if span.status != "down" {
			continue
		}
		if n := len(out); n > 0 && out[n-1].Status == span.status && out[n-1].End.Equal(span.start) {
			out[n-1].End = span.end.UTC()
			out[n-1].DurationSeconds = int64(out[n-1].End.Sub(out[n-1].Start) / time.Second)
			out[n-1].Ongoing = out[n-1].End.Equal(to)
			continue
		}
		out = append(out, AvailabilitySegment{
			Status:          span.status,
			Date:            span.start.In(loc).Format("2006-01-02"),
			Start:           span.start.UTC(),
			End:             span.end.UTC(),
			DurationSeconds: int64(span.end.Sub(span.start) / time.Second),
			Ongoing:         span.end.Equal(to),
		})
	}
	return out
}

// segmentStatus walks the sample timeline and returns how long the device was
// up and down inside [from,to). Unknown is the leftover range time.
func segmentStatus(samples []upSample, from, to time.Time, interval time.Duration) (up, down time.Duration) {
	for _, span := range walkStatus(samples, from, to, interval) {
		switch span.status {
		case "up":
			up += span.end.Sub(span.start)
		case "down":
			down += span.end.Sub(span.start)
		}
	}
	return up, down
}

// availabilityInterval uses the cadence the poller actually applies.
func availabilityInterval(t Target) time.Duration {
	if t.IntervalSeconds <= 0 {
		return defaultAvailabilityInterval
	}
	return time.Duration(t.IntervalSeconds) * time.Second
}

// targetHost extracts the configured host (icmp/snmp). Script targets have none
// in config; their polled host is the credential's, joined at read time.
func targetHost(t Target) string {
	var cfg struct {
		Host string `json:"host"`
	}
	if len(t.Config) > 0 {
		_ = json.Unmarshal(t.Config, &cfg)
	}
	if cfg.Host != "" {
		return cfg.Host
	}
	return t.CredentialHost
}

// percent rounds to two decimals; only percentages are rounded, durations stay
// integer seconds.
func percent(part, whole int64) float64 {
	if whole <= 0 {
		return 0
	}
	return math.Round(float64(part)/float64(whole)*10000) / 100
}

// downtimePercent divides by observed time only, so unknown time is excluded.
// Null when nothing was observed instead of a misleading 0%.
func downtimePercent(up, down int64) *float64 {
	observed := up + down
	if observed <= 0 {
		return nil
	}
	v := math.Round(float64(down)/float64(observed)*10000) / 100
	return &v
}

func (s *DB) QueryMetrics(ctx context.Context, f MetricFilter) ([]Metric, error) {
	query, args, err := buildMetricsQuery(f)
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanMetrics(rows)
}

// buildMetricsQuery emits only the clauses the caller actually needs. The old
// fixed shape wrapped every filter in `$n IS NULL OR ...`, which stops the
// planner from using the index for a known target and (under the generic plan
// pgx prepares) falls back to a wide ts-only bitmap scan: measured 106ms vs
// 36ms for one target over 24h. Time bounds are mandatory (defaulted/capped
// here) for the same reason.
//
// The body stays a group-by: array_agg/DISTINCT ON were benchmarked against
// this on 24h across all targets (DISTINCT ON 711ms vs 206ms), because the
// bucket arithmetic is not sortable by the index and DISTINCT ON needs an extra
// sort. Bucket = range/240 caps each series at 240 points.
// buildMetricsWhere builds the target/corporate/metric/time predicate shared by
// the point query and the stats query. $1..$n are bound through add so both
// callers continue argument numbering after it.
func buildMetricsWhere(f MetricFilter) (string, []any, error) {
	return buildMetricsWhereOn(f, "ts")
}

// buildMetricsWhereOn is buildMetricsWhere with a configurable time column:
// "ts" for the raw hypertable, "bucket" for the 5m continuous aggregate. Keeping
// one builder is what makes the two paths comparable — a divergence here is the
// exact bug class where the aggregate answers a different question than raw.
func buildMetricsWhereOn(f MetricFilter, timeColumn string) (string, []any, error) {
	target, err := nullableUUID(f.TargetID)
	if err != nil {
		return "", nil, err
	}
	from, to := f.window()

	args := []any{}
	where := []string{}
	add := func(v any) string {
		args = append(args, v)
		return fmt.Sprintf("$%d", len(args))
	}
	if target != nil {
		where = append(where, "target_id = "+add(target)+"::uuid")
	}
	if corp := f.CorporateID; corp != "" {
		where = append(where, "target_id IN (SELECT id FROM targets WHERE corporate_id = "+add(corp)+"::uuid)")
	}
	if names := metricNames(f.Metric); len(names) > 0 {
		where = append(where, "metric = ANY("+add(names)+"::text[])")
	}
	where = append(where, timeColumn+" >= "+add(from)+"::timestamptz", timeColumn+" <= "+add(to)+"::timestamptz")
	return strings.Join(where, " AND "), args, nil
}

// buildMetricsQuery picks the relation. Raw stays the default: the router only
// takes over when METRICS_CAGG_MIN_SPAN is set AND the window is at least that
// long, so an unset flag reproduces the pre-cagg behaviour byte for byte.
func buildMetricsQuery(f MetricFilter) (string, []any, error) {
	switch src, _ := pickCaggSource(f); src {
	case source1h:
		return buildCaggMetricsQueryOn("metrics_1h", f)
	case source5m:
		return buildCaggMetricsQuery(f)
	}
	return buildRawMetricsQuery(f)
}

func buildRawMetricsQuery(f MetricFilter) (string, []any, error) {
	if f.Limit <= 0 || f.Limit > 20000 {
		f.Limit = 5000
	}
	where, args, err := buildMetricsWhere(f)
	if err != nil {
		return "", nil, err
	}
	from, to := f.window()
	bucket := effectiveBucket(from, to, f.BucketSeconds)
	bucketArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, bucket)
	limitArg := fmt.Sprintf("$%d", len(args)+1)
	args = append(args, f.Limit)

	// Group on the series *identity*, not on the labels jsonb. jsonb has no
	// index-usable ordering, so grouping on it made Postgres sort and compare
	// JSON for every row in the window: measured 1712ms for one target over
	// 7 days vs 871ms with the identity expression. The labels column is
	// recovered with array_agg instead of being a group key.
	//
	// This also fixes a duplicate-line bug: one interface can carry two label
	// variants in the same window ({"ifIndex":"19"} before a rename,
	// {"name":"sfp-sfpplus1","ifIndex":"19"} after). Grouping on labels emitted
	// both, so a single port drew two series. Identity collapses them.
	//
	// The bucket key is integer arithmetic on purpose: `extract(epoch FROM ts)`
	// is numeric, so `numeric / bigint` ran the whole window through numeric
	// division (~1.3x the cost of the bigint cast). trunc()::bigint divides the
	// same way floor() does for every row in the table (verified 0 mismatches
	// across 2.34M rows, and identical points/timestamps/values).
	identity := seriesIdentityExpr()
	bucketKey := fmt.Sprintf("(trunc(extract(epoch FROM ts))::bigint / GREATEST(%s::bigint, 1))", bucketArg)
	// rn is a per-series cap, not a global one: a global LIMIT ordered by ts
	// would silently drop whole series on a busy target.
	query := fmt.Sprintf(`
		SELECT target_id, metric, value, labels, ts
		FROM (
			SELECT target_id, metric,
				(array_agg(value ORDER BY ts DESC))[1] AS value,
				(array_agg(labels ORDER BY ts DESC))[1] AS labels,
				max(ts) AS ts,
				ROW_NUMBER() OVER (
					PARTITION BY target_id, metric, %[4]s
					ORDER BY max(ts) DESC
				) AS rn
			FROM metrics
			WHERE %[1]s
			GROUP BY target_id, metric, %[5]s,
				%[4]s
		) t
		WHERE rn <= %[3]s
		ORDER BY ts DESC`, where, bucketArg, limitArg, identity, bucketKey)
	return query, args, nil
}

// seriesIdentityExpr mirrors the frontend's series identity so a stats row maps
// back to exactly one plotted line: interfaces key on ifIndex (ignoring the
// name label), OLT series key on pon_id/onu_id, named gauges (storage, disks)
// key on their name, and single-series metrics use an empty id.
func seriesIdentityExpr() string {
	return `CASE
		WHEN labels ? 'ifIndex' THEN labels->>'ifIndex'
		WHEN labels ? 'pon_id' THEN (labels->>'pon_id') || '|' || COALESCE(labels->>'onu_id','') || '|' || metric
		WHEN labels ? 'name' THEN labels->>'name'
		ELSE ''
	END`
}

// TimeWeightedMean is the duration-weighted mean of one series' samples:
// Σ(v_i × Δt_i) / ΣΔt_i with Δt_i = ts_i − ts_{i−1}. ok=false when no duration
// is usable (duplicate timestamps), so callers keep their plain mean.
//
// The poller stores a rate over the interval since the previous poll
// (value = Δoctets×8/Δt for traffic; a level read at the same cadence for
// gauges), and a chart point is the LAST sample of its bucket. Weighting each
// point by the time it covers makes the average equal to volume ÷ duration and
// independent of poll cadence and gaps. A plain per-sample mean counted a 4h
// gap as one vote and let the 60s-era of a series outvote the 300s-era 5:1
// (measured on UPSTREAM if12 over 30 days: 972 vs 1011 Mbps, −3.9%).
//
// The first point represents the interval that started at or before the window
// edge; its lead is clipped to `from` and capped at the next interval, so a
// series that starts mid-window (new target/series) cannot inherit days of
// empty lead as one sample.
func TimeWeightedMean(points []Metric, from time.Time) (float64, bool) {
	if len(points) == 0 {
		return 0, false
	}
	if len(points) == 1 {
		return points[0].Value, true
	}
	pts := make([]Metric, len(points))
	copy(pts, points)
	sort.Slice(pts, func(i, j int) bool { return pts[i].TS.Before(pts[j].TS) })
	var sum, weight float64
	for i := 1; i < len(pts); i++ {
		dt := pts[i].TS.Sub(pts[i-1].TS).Seconds()
		if dt <= 0 {
			continue
		}
		sum += pts[i].Value * dt
		weight += dt
	}
	lead := pts[0].TS.Sub(from).Seconds()
	if next := pts[1].TS.Sub(pts[0].TS).Seconds(); lead > next {
		lead = next
	}
	if lead > 0 {
		sum += pts[0].Value * lead
		weight += lead
	}
	if weight <= 0 {
		return 0, false
	}
	return sum / weight, true
}

// TimeWeightedAverages replaces each stats row's Avg with the duration-weighted
// mean of the chart points returned alongside it.
//
// Min/max stay the SQL values (exact extremes over raw samples) and count stays
// the raw sample count; only Avg changes, because a per-sample mean is the wrong
// question for a sampled rate. Series are matched by seriesIDOf, the Go mirror
// of seriesIdentityExpr.
func TimeWeightedAverages(points []Metric, stats []SeriesStats, from time.Time) {
	if len(points) == 0 || len(stats) == 0 {
		return
	}
	type key struct{ metric, series string }
	bySeries := make(map[key][]Metric, len(stats))
	for _, p := range points {
		k := key{p.Metric, seriesIDOf(p)}
		bySeries[k] = append(bySeries[k], p)
	}
	for i := range stats {
		pts := bySeries[key{stats[i].Metric, stats[i].SeriesID}]
		if avg, ok := TimeWeightedMean(pts, from); ok {
			stats[i].Avg = avg
		}
	}
}

// seriesIDOf mirrors seriesIdentityExpr in Go: ifIndex, then pon_id|onu_id|
// metric, then a named gauge's name, else "". Labels arrive from JSON with
// numbers as float64, so format them the way Postgres' ->> text cast does.
func seriesIDOf(m Metric) string {
	if v, ok := m.Labels["ifIndex"]; ok {
		return labelText(v)
	}
	if v, ok := m.Labels["pon_id"]; ok {
		return labelText(v) + "|" + labelText(m.Labels["onu_id"]) + "|" + m.Metric
	}
	if v, ok := m.Labels["name"]; ok {
		return labelText(v)
	}
	return ""
}

func labelText(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(t)
	default:
		return fmt.Sprint(t)
	}
}

// SeriesStats is the min/avg/max of one series over the queried window. Min and
// max are the exact extremes of the stored samples and count is the raw sample
// count; Avg is the time-weighted mean of the returned chart points (see
// TimeWeightedAverages), not a per-sample mean.
type SeriesStats struct {
	Metric   string  `json:"metric"`
	SeriesID string  `json:"series_id"`
	Min      float64 `json:"min"`
	Max      float64 `json:"max"`
	Avg      float64 `json:"avg"`
	Count    int64   `json:"count"`
}

// QueryStats aggregates each series over the same filter as QueryMetrics.
// Min/max/count describe the stored samples themselves (every raw sample in the
// window), so min/max are the true peaks/dips and a long range does not look at
// one sample per bucket. Avg is computed from raw/cagg here as a per-sample
// mean, then replaced with the time-weighted mean of the returned chart points
// by TimeWeightedAverages (the /api/metrics controller calls it) — this SQL
// value is only the fallback when a series has no points. Error counters are
// still raw cumulative values in storage, so their per-sample rate is derived
// with LAG (each sample's delta over the previous one); every other metric is
// already a rate or a gauge.
func (s *DB) QueryStats(ctx context.Context, f MetricFilter) ([]SeriesStats, error) {
	src, _ := pickCaggSource(f)
	if src != sourceRaw {
		buildStats := buildCaggStatsQuery
		if src == source1h {
			buildStats = func(mf MetricFilter) (string, []any, error) {
				return buildCaggStatsQueryOn("metrics_1h", mf)
			}
		}
		if rest, counters, ok := caggStatsSplit(f); ok {
			out, err := s.queryStats(ctx, buildStats, rest)
			if err != nil {
				return nil, err
			}
			if counters != nil {
				tail, err := s.queryStats(ctx, buildStatsQuery, *counters)
				if err != nil {
					return nil, err
				}
				out = append(out, tail...)
			}
			return out, nil
		}
		// Every metric, or counters only: the lag() rate forces raw. One query.
	}
	return s.queryStats(ctx, buildStatsQuery, f)
}

// queryStats runs one stats query shape and scans the rows.
func (s *DB) queryStats(ctx context.Context, build func(MetricFilter) (string, []any, error), f MetricFilter) ([]SeriesStats, error) {
	query, args, err := build(f)
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]SeriesStats, 0)
	for rows.Next() {
		var st SeriesStats
		if err := rows.Scan(&st.Metric, &st.SeriesID, &st.Min, &st.Max, &st.Avg, &st.Count); err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

// TrafficUsage is one interface's integrated traffic over a query window.
type TrafficUsage struct {
	IfIndex       string
	Name          string
	DownloadBytes float64
	UploadBytes   float64
}

// TrafficUsage integrates the stored bps samples of ifInOctets/ifOutOctets into
// a byte total per interface. Each sample is the mean rate over the interval
// since the previous poll (the poller derives it from the counter delta and
// stamps it at poll start), so bytes = rate × (ts − prev_ts) / 8, summed per
// series. That makes the integral exact at every polling cadence and counts a
// poll gap as zero traffic instead of inventing a rate for it. The first sample
// in the window has no preceding timestamp inside it and contributes nothing.
// interfaces, when non-empty, limits the result to those ifIndex values.
func (s *DB) TrafficUsage(ctx context.Context, f MetricFilter, interfaces []string) ([]TrafficUsage, error) {
	from, to := f.window()
	args := []any{}
	add := func(v any) string {
		args = append(args, v)
		return fmt.Sprintf("$%d", len(args))
	}
	where := []string{"metric IN ('ifInOctets','ifOutOctets')", "labels ? 'ifIndex'"}
	if f.TargetID != "" {
		target, err := nullableUUID(f.TargetID)
		if err != nil {
			return nil, err
		}
		where = append(where, "target_id = "+add(target)+"::uuid")
	}
	if f.CorporateID != "" {
		where = append(where, "target_id IN (SELECT id FROM targets WHERE corporate_id = "+add(f.CorporateID)+"::uuid)")
	}
	// One lookback step so the first in-window sample still has the previous
	// timestamp to integrate from; that sample's bytes cover the interval before
	// the window edge and are excluded below. Without it every export loses up
	// to one poll interval of traffic at the start.
	const lookback = 10 * time.Minute
	where = append(where,
		"ts >= "+add(from.Add(-lookback))+"::timestamptz",
		"ts <= "+add(to)+"::timestamptz")
	if len(interfaces) > 0 {
		where = append(where, "labels->>'ifIndex' = ANY("+add(interfaces)+"::text[])")
	}

	query := fmt.Sprintf(`
		WITH s AS (
			SELECT metric, labels->>'ifIndex' AS if_index, labels->>'name' AS name, ts,
				value * GREATEST(extract(epoch FROM ts - lag(ts) OVER w), 0) / 8 AS bytes
			FROM metrics
			WHERE %s
			WINDOW w AS (PARTITION BY target_id, metric, labels->>'ifIndex' ORDER BY ts)
		)
		SELECT if_index, coalesce(max(name), ''), metric,
			coalesce(sum(CASE WHEN ts >= %s::timestamptz THEN bytes ELSE 0 END), 0)
		FROM s
		GROUP BY if_index, metric`, strings.Join(where, " AND "), add(from))

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	byIndex := make(map[string]*TrafficUsage)
	order := make([]string, 0)
	for rows.Next() {
		var (
			index, name, metric string
			bytes               float64
		)
		if err := rows.Scan(&index, &name, &metric, &bytes); err != nil {
			return nil, err
		}
		usage := byIndex[index]
		if usage == nil {
			usage = &TrafficUsage{IfIndex: index, Name: name}
			byIndex[index] = usage
			order = append(order, index)
		}
		if name != "" {
			usage.Name = name
		}
		if metric == "ifInOctets" {
			usage.DownloadBytes = bytes
		} else {
			usage.UploadBytes = bytes
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := make([]TrafficUsage, 0, len(order))
	for _, index := range order {
		out = append(out, *byIndex[index])
	}
	return out, nil
}

// TrafficPeakP95 is the raw-sample peak and 95th percentile of one traffic
// series over a window, with the raw sample count behind them.
type TrafficPeakP95 struct {
	Peak  float64
	P95   float64
	Count int64
}

// TrafficPeakP95BySeries computes peak/P95 over the RAW samples of
// ifInOctets/ifOutOctets (the same population as the chart card's Max), keyed
// "metric|ifIndex".
//
// The PDF chart is drawn from bucket-last points, so reducing those points
// under-reads the true peak (30 d UPSTREAM if12: 2,247 vs 2,389 Mbps, −6 %)
// and turns P95 into a percentile of one sample per bucket instead of of every
// sample. One grouped pass with percentile_disc; measured 110 ms @7 d and
// 1.04 s @30 d for a 25-interface target, paid only on an on-demand export.
func (s *DB) TrafficPeakP95BySeries(ctx context.Context, f MetricFilter, interfaces []string) (map[string]TrafficPeakP95, error) {
	from, to := f.window()
	args := []any{}
	add := func(v any) string {
		args = append(args, v)
		return fmt.Sprintf("$%d", len(args))
	}
	where := []string{"metric IN ('ifInOctets','ifOutOctets')", "labels ? 'ifIndex'"}
	if f.TargetID != "" {
		target, err := nullableUUID(f.TargetID)
		if err != nil {
			return nil, err
		}
		where = append(where, "target_id = "+add(target)+"::uuid")
	}
	if f.CorporateID != "" {
		where = append(where, "target_id IN (SELECT id FROM targets WHERE corporate_id = "+add(f.CorporateID)+"::uuid)")
	}
	where = append(where, "ts >= "+add(from)+"::timestamptz", "ts <= "+add(to)+"::timestamptz")
	if len(interfaces) > 0 {
		where = append(where, "labels->>'ifIndex' = ANY("+add(interfaces)+"::text[])")
	}
	query := fmt.Sprintf(`
		SELECT metric, labels->>'ifIndex' AS if_index,
			max(value) AS peak,
			percentile_disc(0.95) WITHIN GROUP (ORDER BY value) AS p95,
			count(*) AS n
		FROM metrics
		WHERE %s
		GROUP BY 1, 2`, strings.Join(where, " AND "))

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]TrafficPeakP95)
	for rows.Next() {
		var metric, ifIndex string
		var st TrafficPeakP95
		if err := rows.Scan(&metric, &ifIndex, &st.Peak, &st.P95, &st.Count); err != nil {
			return nil, err
		}
		out[metric+"|"+ifIndex] = st
	}
	return out, rows.Err()
}

// buildStatsQuery is split out from QueryStats so its SQL shape can be tested
// without a database (the window functions and grouping are the fragile part).
//
// Stats aggregate every raw sample in the filter window — min, max, avg and
// count over the stored time-series values, not over one bucketed point per
// chart bucket. Min/max therefore show real peaks/dips in the data and avg is
// the true mean of all samples regardless of chart range.
//
// Only ifInErrors/ifOutErrors are raw cumulative counters that need a LAG rate.
// The window clause used to sit on the whole query, which made Postgres sort and
// buffer every partition in the window for all ~39 metrics: measured 1401ms for
// one target over 7 days, against 163ms with no LAG at all. Splitting the two
// error metrics into their own branch costs 250ms and returns byte-identical
// min/max/avg/count for every series (verified 40/40 on a 7-day window).
func buildStatsQuery(f MetricFilter) (string, []any, error) {
	where, args, err := buildMetricsWhere(f)
	if err != nil {
		return "", nil, err
	}
	identity := seriesIdentityExpr()
	query := fmt.Sprintf(`
		SELECT metric, series_id,
			min(v) AS min, max(v) AS max, avg(v) AS avg, count(*) AS count
		FROM (
			SELECT metric, %[1]s AS series_id, value AS v
			FROM metrics
			WHERE %[2]s AND metric NOT IN ('ifInErrors','ifOutErrors')
			UNION ALL
			SELECT metric, %[1]s AS series_id,
				(CASE WHEN value >= lag(value) OVER w
					THEN value - lag(value) OVER w ELSE value END)
					/ NULLIF(extract(epoch FROM (ts - lag(ts) OVER w)), 0) AS v
			FROM metrics
			WHERE %[2]s AND metric IN ('ifInErrors','ifOutErrors')
			WINDOW w AS (PARTITION BY target_id, metric, %[1]s ORDER BY ts)
		) s
		WHERE v IS NOT NULL
		GROUP BY metric, series_id`, identity, where)
	return query, args, nil
}

// metricNames splits the CSV filter and drops empties, so `metric=` (or a
// trailing comma) is "no filter" instead of an empty-string series match.
func metricNames(csv string) []string {
	parts := strings.Split(csv, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}

// nullableUUID turns an empty target filter into SQL NULL and rejects a
// malformed id before it reaches the ::uuid cast.
func nullableUUID(id string) (any, error) {
	if id == "" {
		return nil, nil
	}
	u, err := uuid.Parse(id)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidTargetID, err)
	}
	return u.String(), nil
}

func (s *DB) LatestMetrics(ctx context.Context, targetID string) ([]Metric, error) {
	return s.LatestMetricsScoped(ctx, targetID, "")
}

// LatestMetricsScoped narrows the latest-value query to one corporate when
// corporateID is set (client role). Empty corporateID returns global results.
func (s *DB) LatestMetricsScoped(ctx context.Context, targetID, corporateID string) ([]Metric, error) {
	target, err := nullableUUID(targetID)
	if err != nil {
		return nil, err
	}
	// Two shapes instead of `$1 IS NULL OR target_id = $1`: the OR wrapper
	// prevents an index scan on target_id and forces a generic plan, and this
	// runs every 10s from three pages. Without a target the ts index bounds the
	// 2h window instead.
	var rows pgx.Rows
	switch {
	case corporateID != "":
		// Clients always carry a corporate scope; fold it into the predicate so
		// a client cannot read another corporate's series by guessing target ids.
		if target == nil {
			rows, err = s.pool.Query(ctx, `
				SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
				FROM metrics
				WHERE ts >= now() - $1::interval
				  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $2::uuid)
				ORDER BY target_id, metric, labels, ts DESC`,
				latestWindow, corporateID)
		} else {
			rows, err = s.pool.Query(ctx, `
				SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
				FROM metrics
				WHERE target_id = $1::uuid
				  AND ts >= now() - $2::interval
				  AND target_id IN (SELECT id FROM targets WHERE corporate_id = $3::uuid)
				ORDER BY target_id, metric, labels, ts DESC`,
				target, latestWindow, corporateID)
		}
	case target == nil:
		rows, err = s.pool.Query(ctx, `
			SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
			FROM metrics
			WHERE ts >= now() - $1::interval
			ORDER BY target_id, metric, labels, ts DESC`,
			latestWindow)
	default:
		rows, err = s.pool.Query(ctx, `
			SELECT DISTINCT ON (target_id, metric, labels) target_id, metric, value, labels, ts
			FROM metrics
			WHERE target_id = $1::uuid
			  AND ts >= now() - $2::interval
			ORDER BY target_id, metric, labels, ts DESC`,
			target, latestWindow)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ms, err := scanMetrics(rows)
	if err != nil {
		return nil, err
	}
	return dedupeInterfaceSeries(ms), nil
}

// LatestMetricsCatalog lists the newest sample per series for ONE target,
// without a time window.
//
// LatestMetricsScoped answers "what is this device reporting right now", so a
// silent target correctly disappears. The sensor board needs the opposite: the
// set of series the device HAS, even when it stopped reporting. Anchored on
// now()-15m, an outage longer than the window emptied /api/metrics/available
// and the whole tile board vanished — exactly when its history was worth
// opening.
//
// No window at all, because DISTINCT ON (metric) is served directly by
// (target_id, metric, ts) — adding a bound only forces a scan of the recent
// chunk. Measured per target: 2-3ms live window, 4-12ms unbounded (worst case
// UPSTREAM, 142k rows/day), 2.4ms for a target silent 7 days.
func (s *DB) LatestMetricsCatalog(ctx context.Context, targetID, corporateID string) ([]Metric, error) {
	target, err := nullableUUID(targetID)
	if err != nil {
		return nil, err
	}
	if target == nil {
		return nil, nil
	}
	args := []any{target}
	scope := ""
	if corporateID != "" {
		// Same shape as LatestMetricsScoped: the corporate filter is a
		// predicate, so a client cannot read another corporate's series by
		// guessing a target id.
		scope = "AND target_id IN (SELECT id FROM targets WHERE corporate_id = $2::uuid)"
		args = append(args, corporateID)
	}
	// DISTINCT ON (metric) only — NOT (metric, labels). This returns a metric-NAME
	// catalog (groupMetrics keeps MetricInfo{Name, Display} plus the `group`
	// label), not a series listing, and jsonb has no index-usable ordering: with
	// labels in the sort key Postgres read and sorted the target's ENTIRE history
	// (1.14M rows, 121 MB external merge, 7.85 s on UPSTREAM) to emit 100 rows.
	// Dropping it turns the plan into Custom Scan (SkipScan) over
	// metrics_target_metric_ts_idx, which jumps straight to the newest row per
	// metric: measured 7.85 s -> 10 ms in psql, 7.5 s -> 0.06 s through the API.
	// Equivalence verified per target: identical metric-name set on all 12
	// targets (diff 0) and no metric loses the `group` label it is grouped by.
	query := fmt.Sprintf(`
		SELECT DISTINCT ON (target_id, metric) target_id, metric, value, labels, ts
		FROM metrics
		WHERE target_id = $1::uuid
		  %s
		ORDER BY target_id, metric, ts DESC`, scope)
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ms, err := scanMetrics(rows)
	if err != nil {
		return nil, err
	}
	return dedupeInterfaceSeries(ms), nil
}

// dedupeInterfaceSeries collapses interface metrics that differ only by the
// "name" label. Adding the interface name label changes the label set, so the
// DISTINCT ON (metric, labels) query above can return both an old (nameless)
// and a new (named) series for the same ifIndex. Keep the freshest row so the
// API returns one clean series per interface.
func dedupeInterfaceSeries(ms []Metric) []Metric {
	best := make(map[string]Metric, len(ms))
	order := make([]string, 0, len(ms))
	for _, m := range ms {
		key := m.TargetID + "|" + m.Metric + "|" + string(mustJSON(m.Labels))
		if v, ok := m.Labels["ifIndex"]; ok {
			key = m.TargetID + "|" + m.Metric + "|if|" + fmt.Sprint(v)
		}
		cur, seen := best[key]
		if !seen {
			order = append(order, key)
		}
		if !seen || m.TS.After(cur.TS) {
			best[key] = m
		}
	}
	out := make([]Metric, 0, len(order))
	for _, k := range order {
		out = append(out, best[k])
	}
	return out
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

func scanMetrics(rows pgx.Rows) ([]Metric, error) {
	out := make([]Metric, 0)
	for rows.Next() {
		var m Metric
		var labels []byte
		if err := rows.Scan(&m.TargetID, &m.Metric, &m.Value, &labels, &m.TS); err != nil {
			return nil, err
		}
		if len(labels) > 0 {
			_ = json.Unmarshal(labels, &m.Labels)
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
