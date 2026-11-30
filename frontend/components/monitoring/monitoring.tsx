"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  CheckCircle2,
  Database,
  HardDrive,
  RefreshCw,
  Server,
  Timer,
  XCircle,
} from "lucide-react"

import { fetchMonitoring, type MonitoringResponse } from "@/lib/api"

function num(value: unknown, digits = 0): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(digits)
    : "—"
}

// count formats an integer count with thousands separators (53060 → 53.060).
function count(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(value).toLocaleString("id-ID")
    : "—"
}

// bytes renders a byte count in the largest unit that keeps it readable.
function bytes(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return "—"
  }
  const units = ["B", "KB", "MB", "GB", "TB"]
  let n = value
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i += 1
  }
  return `${n.toFixed(i === 0 ? 0 : 2)} ${units[i]}`
}

// rate renders rows/second plus the implied per-day volume, because "364/s"
// alone hides whether that is 4 MB or 4 GB a day.
function rowsPerDay(perSecond: number): string {
  return `${count(perSecond * 86400)} rows/day`
}

function relativeTime(value: string | null) {
  if (!value) return "—"
  const seconds = Math.max(
    0,
    Math.round((Date.now() - new Date(value).getTime()) / 1000)
  )
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86400)}d ago`
}

function uptime(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—"
  const total = Math.max(0, Math.floor(value))
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

function Badge({ ok, label }: { ok: boolean; label: string }) {
  const Icon = ok ? CheckCircle2 : XCircle
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium capitalize ${
        ok
          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
          : "bg-red-500/10 text-red-700 dark:text-red-400"
      }`}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  )
}

function Card({
  title,
  icon,
  badge,
  children,
}: {
  title: string
  icon: React.ReactNode
  badge?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="rounded-xl border bg-background p-5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{title}</p>
        {icon}
      </div>
      {badge && <div className="mt-3">{badge}</div>}
      <dl className="mt-3 space-y-1.5 text-sm">{children}</dl>
    </div>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  )
}

// Stat is the big-number variant used by the storage band: the number is the
// headline, the hint carries the qualifier (approximate / per day).
function Stat({
  label,
  value,
  hint,
}: {
  label: string
  value: React.ReactNode
  hint?: string
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      {hint ? (
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}

export function Monitoring() {
  const [data, setData] = useState<MonitoringResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const fetching = useRef(false)

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setLoading(true)
    try {
      const next = await fetchMonitoring()
      setData(next)
      setError(null)
      setUpdatedAt(Date.now())
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to load monitoring"
      )
    } finally {
      fetching.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0)
    const interval = window.setInterval(() => void load(), 10000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(interval)
    }
  }, [load])

  const server = data?.server
  const requests = data?.requests
  const database = data?.database
  const poller = data?.poller
  const stats = database?.stats
  const insertRate = stats?.insert_rate ?? 0
  const bytesPerRow =
    stats && stats.rows > 0 ? stats.total_bytes / stats.rows : 0

  const dbOk = Boolean(
    database?.reachable &&
      !database?.error &&
      (!database?.timescaledb || database?.metrics_hypertable)
  )
  const overallOk = data?.status === "ok"

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {data ? (
            <Badge ok={overallOk} label={data.status} />
          ) : (
            <span className="text-sm text-muted-foreground">Loading…</span>
          )}
          {updatedAt && (
            <span className="text-xs text-muted-foreground">
              Updated {relativeTime(new Date(updatedAt).toISOString())}
            </span>
          )}
        </div>
        <button
          className="inline-flex items-center justify-center gap-2 rounded-md border bg-background px-3.5 py-2 text-sm font-medium shadow-xs transition-colors hover:bg-accent disabled:opacity-50"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </header>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
          {data !== null && " — showing stale data"}
        </div>
      )}

      <section className="rounded-xl border bg-background p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="size-4 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Data metrics</p>
          </div>
          <span className="text-xs text-muted-foreground">
            {stats?.chunks ?? 0} chunk
            {stats?.compressed_chunks
              ? ` · ${stats.compressed_chunks} terkompresi`
              : ""}
          </span>
        </div>
        <dl className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Jumlah baris"
            value={count(stats?.rows)}
            hint={
              stats?.rows_approximate
                ? "perkiraan dari statistik chunk"
                : undefined
            }
          />
          <Stat
            label="Insert rate"
            value={`${num(insertRate, 1)} /s`}
            hint={rowsPerDay(insertRate)}
          />
          <Stat
            label="Total ukuran"
            value={bytes(stats?.total_bytes)}
            hint={bytesPerRow ? `${bytes(bytesPerRow)} / baris` : undefined}
          />
          <Stat
            label="Tambah / hari"
            value={bytes(insertRate * 86400 * bytesPerRow)}
            hint="estimasi: insert rate × ukuran per baris"
          />
        </dl>
        {stats?.error ? (
          <p className="mt-3 text-xs break-words text-red-600 dark:text-red-400">
            {stats.error}
          </p>
        ) : null}
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card
          title="Server load"
          icon={<Server className="size-4 text-muted-foreground" />}
        >
          <Row label="Goroutines" value={num(server?.goroutines)} />
          <Row label="In flight" value={num(server?.in_flight)} />
          <Row label="Heap" value={`${num(server?.heap_alloc_mb, 1)} MB`} />
          <Row label="Uptime" value={uptime(server?.uptime_seconds)} />
        </Card>

        <Card
          title="Requests"
          icon={<Timer className="size-4 text-muted-foreground" />}
        >
          <Row label="Rate" value={`${num(requests?.per_second, 2)} /s`} />
          <Row
            label="Error rate"
            value={`${num(
              typeof requests?.error_rate === "number"
                ? requests.error_rate * 100
                : undefined,
              2
            )} %`}
          />
          <Row label="Total" value={num(server?.total_requests)} />
        </Card>

        <Card
          title="TimescaleDB"
          icon={<Database className="size-4 text-muted-foreground" />}
          badge={<Badge ok={dbOk} label={dbOk ? "ok" : "degraded"} />}
        >
          <Row
            label="Timescale"
            value={database?.timescaledb ? "on" : "off"}
          />
          <Row
            label="Hypertable"
            value={database?.metrics_hypertable ? "yes" : "no"}
          />
          <Row label="Latency" value={`${num(database?.latency_ms)} ms`} />
          {database?.error ? (
            <p className="pt-1 text-xs break-words text-red-600 dark:text-red-400">
              {database.error}
            </p>
          ) : null}
        </Card>

        <Card
          title="Worker poller"
          icon={<RefreshCw className="size-4 text-muted-foreground" />}
          badge={
            <Badge
              ok={Boolean(poller?.healthy)}
              label={poller?.healthy ? "healthy" : "degraded"}
            />
          }
        >
          <Row label="Running" value={poller?.running ? "yes" : "no"} />
          <Row label="Workers" value={num(poller?.workers)} />
          <Row
            label="Interval"
            value={`${num(poller?.interval_seconds)}s`}
          />
          <Row
            label="Last poll"
            value={relativeTime(poller?.last_poll_at ?? null)}
          />
        </Card>
      </section>
    </>
  )
}
