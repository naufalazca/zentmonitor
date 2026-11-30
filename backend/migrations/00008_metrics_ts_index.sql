-- +goose Up
-- +goose NO TRANSACTION
-- Timestamp-leading index. The only existing index on metrics leads with
-- target_id, so any query filtered purely by time (the 60s insert-rate count in
-- DB stats, and time-window pruning in general) had to read every row.
--
-- Measured on 109k rows of real data:
--   count(*) WHERE ts > now()-60s   1.34ms -> 0.06ms with this index
--   DISTINCT ON latest (2h window)  ~70ms unchanged (sort by series dominates,
--                                   the composite (target_id,metric,labels,ts)
--                                   variant was also no better and 10MB bigger)
-- so this deliberately stays a single-column ts index; no composite is added
-- until a real query shape needs it.
--
-- Not CONCURRENTLY: TimescaleDB rejects concurrent index builds on a
-- hypertable and metrics may be one in production. Regular build; on a large
-- existing table run the migration in a quiet window.
CREATE INDEX IF NOT EXISTS metrics_ts_idx ON metrics (ts DESC);

-- +goose Down
DROP INDEX IF EXISTS metrics_ts_idx;
