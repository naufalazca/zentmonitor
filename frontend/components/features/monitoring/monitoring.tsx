"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Database, HardDrive, RefreshCw, Server } from "lucide-react"

import { useSession } from "@/hooks/use-session"
import { fetchMonitoring, type MonitoringResponse } from "@/lib/api"
import { StatusBadge } from "@/components/ui/status-badge"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { LoadingText } from "@/components/ui/spinner"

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
  return `${count(perSecond * 86400)} baris/hari`
}

function relativeTime(value: string | null) {
  if (!value) return "—"
  const seconds = Math.max(
    0,
    Math.round((Date.now() - new Date(value).getTime()) / 1000)
  )
  if (seconds < 60) return `${seconds} dtk lalu`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} mnt lalu`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} jam lalu`
  return `${Math.floor(seconds / 86400)} hari lalu`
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

function HealthBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <StatusBadge
      className="capitalize"
      variant={ok ? "success" : "destructive"}
    >
      {label}
    </StatusBadge>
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
    <div className="border-2 border-border bg-card shadow-brutal p-6">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{title}</p>
        {icon}
      </div>
      {badge && <div className="mt-3">{badge}</div>}
      <dl className="mt-3 space-y-1.5 text-sm">{children}</dl>
    </div>
  )
}

function Row({
  label,
  value,
  hint,
}: {
  label: string
  value: React.ReactNode
  hint?: string
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-muted-foreground">
        {label}
        {hint && (
          <span className="block text-xs opacity-60">{hint}</span>
        )}
      </dt>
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
      <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums">
        {value}
      </dd>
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
  const session = useSession()
  const allowed = session?.role === "superadmin"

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
    if (!allowed) return
    const initial = window.setTimeout(() => void load(), 0)
    const interval = window.setInterval(() => void load(), 10000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(interval)
    }
  }, [allowed, load])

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

  if (session && !allowed) {
    return (
      <div className="border-2 border-border bg-card shadow-brutal p-8 text-center text-sm text-muted-foreground">
        Hanya superadmin yang dapat mengakses monitoring.
      </div>
    )
  }

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {data ? (
            <HealthBadge ok={overallOk} label={data.status} />
          ) : (
            <LoadingText
              className="text-sm text-muted-foreground"
              label="Memuat…"
            />
          )}
          {updatedAt && (
            <span className="text-xs text-muted-foreground">
              Diperbarui {relativeTime(new Date(updatedAt).toISOString())}
            </span>
          )}
        </div>
        <Button
          onClick={() => void load()}
          disabled={loading}
          variant="outline"
        >
          <RefreshCw className={loading ? "animate-spin" : ""} />
          Muat ulang
        </Button>
      </header>

      {error && (
        <Alert variant="destructive">
          {error}
          {data !== null && " — menampilkan data lama"}
        </Alert>
      )}

      <section className="border-2 border-border bg-card shadow-brutal p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="size-4 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Metrik data</p>
          </div>
          <span className="text-xs text-muted-foreground">
            {stats?.chunks ?? 0} chunk
            {stats?.compressed_chunks
              ? ` · ${stats.compressed_chunks} terkompresi`
              : ""}
          </span>
        </div>
        <dl className="mt-5 grid gap-x-6 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <Stat
            label="Baris sensor"
            value={count(stats?.rows)}
            hint={
              stats?.rows_approximate
                ? "perkiraan dari statistik chunk"
                : undefined
            }
          />
          <Stat
            label="Baris netflow"
            value={count(stats?.netflow_rows)}
            hint="flow_as + flow_ip agregat"
          />
          <Stat
            label="Laju insert"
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
          <p className="mt-3 text-xs break-words text-destructive">
            {stats.error}
          </p>
        ) : null}
      </section>

      <section className="grid gap-6 lg:grid-cols-3">
        <Card
          title="Server GO"
          icon={<Server className="size-4 text-muted-foreground" />}
        >
          <Row
            label="Goroutine"
            value={num(server?.goroutines)}
            hint="Proses berjalan"
          />
          <Row
            label="Permintaan aktif"
            value={num(server?.in_flight)}
            hint="Sedang diproses"
          />
          <Row
            label="Memori (heap)"
            value={`${num(server?.heap_alloc_mb, 1)} MB`}
            hint="Dipakai aplikasi"
          />
          <Row
            label="Waktu aktif"
            value={uptime(server?.uptime_seconds)}
            hint="Sejak server hidup"
          />
          <Row
            label="Laju permintaan"
            value={`${num(requests?.per_second, 2)} /s`}
          />
          <Row
            label="Laju error"
            value={`${num(
              typeof requests?.error_rate === "number"
                ? requests.error_rate * 100
                : undefined,
              2
            )} %`}
          />
          <Row label="Total permintaan" value={num(server?.total_requests)} />
        </Card>

        <Card
          title="Timescale DB"
          icon={<Database className="size-4 text-muted-foreground" />}
          badge={<HealthBadge ok={dbOk} label={dbOk ? "ok" : "degraded"} />}
        >
          <Row label="Timescale" value={database?.timescaledb ? "on" : "off"} />
          <Row
            label="Hypertable"
            value={database?.metrics_hypertable ? "ya" : "tidak"}
          />
          <Row label="Latensi" value={`${num(database?.latency_ms)} ms`} />
          {stats?.has_pg_memory ? (
            <Row
              label="Memori Postgres"
              value={bytes(stats.pg_memory_bytes)}
              hint="Shared memory"
            />
          ) : null}
          {database?.error ? (
            <p className="pt-1 text-xs break-words text-destructive">
              {database.error}
            </p>
          ) : null}
        </Card>

        <Card
          title="Worker"
          icon={<RefreshCw className="size-4 text-muted-foreground" />}
          badge={
            <HealthBadge
              ok={Boolean(poller?.healthy)}
              label={poller?.healthy ? "sehat" : "degraded"}
            />
          }
        >
          <Row label="Berjalan" value={poller?.running ? "ya" : "tidak"} />
          <Row label="Worker" value={num(poller?.workers)} />
          <Row
            label="Interval"
            value={`${num(poller?.interval_seconds)} dtk`}
          />
          <Row
            label="Poll terakhir"
            value={relativeTime(poller?.last_poll_at ?? null)}
          />
        </Card>
      </section>
    </>
  )
}
