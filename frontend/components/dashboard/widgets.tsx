"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  CheckCircle2,
  Clock3,
  Database,
  RefreshCw,
  Server,
  ServerCog,
  XCircle,
} from "lucide-react"

import {
  fetchMonitoring,
  type Device,
  type DeviceStatus,
  type MonitoringResponse,
} from "@/lib/api"
import { StatusBadge } from "@/components/status-badge"
import { LoadingState, LoadingText } from "@/components/ui/spinner"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

const statusVariants = {
  up: "success",
  down: "destructive",
  unknown: "muted",
} as const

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

function DeviceStatusBadge({ status }: { status: DeviceStatus }) {
  return (
    <StatusBadge className="capitalize" variant={statusVariants[status]}>
      {status}
    </StatusBadge>
  )
}

// Stat tiles are flat tone blocks (yellow paper, lime, coral, sky) with ink
// type — the neo-brutalist summary row. Icon sits in its own framed chip.
export function DeviceStats({ devices }: { devices: Device[] }) {
  const counts = {
    total: devices.length,
    up: devices.filter((device) => device.status === "up").length,
    down: devices.filter((device) => device.status === "down").length,
    unknown: devices.filter((device) => device.status === "unknown").length,
  }
  const availability = counts.total
    ? Math.round((counts.up / counts.total) * 100)
    : 0

  const tiles = [
    {
      label: "Total device",
      value: counts.total,
      hint: "Sedang dipantau",
      tone: "bg-tone-yellow",
      icon: Server,
    },
    {
      label: "Tersedia",
      value: counts.up,
      hint: `${availability}% ketersediaan`,
      tone: "bg-tone-lime",
      icon: CheckCircle2,
    },
    {
      label: "Tidak terjangkau",
      value: counts.down,
      hint: "Perlu perhatian",
      tone: "bg-tone-coral",
      icon: XCircle,
    },
    {
      label: "Tidak diketahui",
      value: counts.unknown,
      hint: "Menunggu pemeriksaan pertama",
      tone: "bg-tone-sky",
      icon: Clock3,
    },
  ]

  return (
    <section
      aria-label="Ringkasan device"
      className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4"
    >
      {tiles.map(({ label, value, hint, tone, icon: Icon }) => (
        <div
          className={`rounded-none border-2 border-border p-5 text-tone-ink shadow-brutal transition-transform hover:-translate-y-0.5 ${tone}`}
          key={label}
        >
          <div className="flex items-start justify-between gap-2">
            <p className="font-mono text-[11px] font-bold tracking-wider uppercase">
              {label}
            </p>
            <span
              aria-hidden="true"
              className="grid size-8 shrink-0 place-items-center border-2 border-tone-ink/80"
            >
              <Icon className="size-4" />
            </span>
          </div>
          <p className="mt-4 font-heading text-5xl leading-none tabular-nums">
            {value}
          </p>
          <p className="mt-2 font-mono text-[11px] font-medium opacity-80">
            {hint}
          </p>
        </div>
      ))}
    </section>
  )
}

export function DeviceTable({
  devices,
  loading,
}: {
  devices: Device[]
  loading: boolean
}) {
  return (
    <section className="overflow-hidden rounded-none border-2 border-border bg-card shadow-brutal">
      <div className="flex items-center justify-between border-b-2 border-border bg-muted px-6 py-5">
        <div>
          <h2 className="font-heading text-sm uppercase tracking-wide">
            Device dipantau
          </h2>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
            Status diperbarui otomatis tiap 10 detik
          </p>
        </div>
        <span className="border-2 border-border bg-primary px-2.5 py-1 font-mono text-xs font-bold text-primary-foreground shadow-brutal-sm">
          {devices.length} device
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b-2 border-border bg-muted font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
            <tr>
              {[
                "Device",
                "Host",
                "Tipe",
                "Status",
                "Terakhir terlihat",
                "Interval",
                "Aktif",
              ].map((heading) => (
                <th className="px-6 py-4 font-bold" key={heading} scope="col">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-border/40">
            {loading && devices.length === 0 ? (
              <tr>
                <td
                  className="px-6 py-12 text-center text-muted-foreground"
                  colSpan={7}
                >
                  <LoadingText label="Memuat device…" />
                </td>
              </tr>
            ) : devices.length === 0 ? (
              <tr>
                <td
                  className="px-6 py-12 text-center text-muted-foreground"
                  colSpan={7}
                >
                  Belum ada device
                </td>
              </tr>
            ) : (
              devices.map((device) => (
                <tr
                  className="transition-colors hover:bg-muted/60"
                  key={device.id}
                >
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <span
                        className={`size-2.5 border border-border ${device.status === "up" ? "bg-success" : device.status === "down" ? "bg-destructive" : "bg-muted-foreground/40"}`}
                      />
                      <span className="font-semibold">{device.name}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4 font-mono text-xs text-muted-foreground">
                    {device.config?.host || device.credential_host || "—"}
                  </td>
                  <td className="px-6 py-4">
                    <span className="border-2 border-border bg-card px-2 py-0.5 font-mono text-[11px] font-bold uppercase">
                      {device.kind}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <DeviceStatusBadge status={device.status} />
                  </td>
                  <td className="px-6 py-4 text-muted-foreground">
                    {relativeTime(device.lastSeen)}
                  </td>
                  <td className="px-6 py-4 text-muted-foreground">
                    {device.interval_seconds}s
                  </td>
                  <td className="px-6 py-4 text-muted-foreground">
                    {device.enabled ? "Ya" : "Tidak"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function HealthRow({
  icon,
  label,
  ok,
  detail,
}: {
  icon: ReactNode
  label: string
  ok: boolean
  detail: string
}) {
  const Icon = ok ? CheckCircle2 : XCircle
  return (
    <div className="flex items-center justify-between gap-3 border-2 border-border bg-card px-5 py-4">
      <div className="flex items-center gap-3">
        {icon}
        <div>
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{detail}</p>
        </div>
      </div>
      <Icon
        aria-hidden="true"
        className={`size-4 ${ok ? "text-success" : "text-destructive"}`}
      />
      <span className="sr-only">{ok ? "sehat" : "bermasalah"}</span>
    </div>
  )
}

export function HealthWidget() {
  const [health, setHealth] = useState<MonitoringResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setHealth(await fetchMonitoring())
      setError(null)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to load health"
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0)
    const interval = window.setInterval(() => void load(), 15000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(interval)
    }
  }, [load])

  return (
    <section className="rounded-none border-2 border-border bg-card shadow-brutal">
      <div className="flex items-center justify-between border-b-2 border-border bg-muted px-6 py-5">
        <div>
          <h2 className="font-heading text-sm uppercase tracking-wide">
            Kesehatan sistem
          </h2>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
            Ringkasan server, database, dan poller
          </p>
        </div>
        <Button
          variant="outline"
          aria-label="Muat ulang health"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw className={loading ? "animate-spin" : ""} />
          <span className="sr-only sm:not-sr-only">Muat ulang</span>
        </Button>
      </div>
      <div className="space-y-3 p-6">
        {error ? (
          <Alert variant="destructive">{error}</Alert>
        ) : !health ? (
          <LoadingState label="Memuat health…" />
        ) : (
          <>
            <HealthRow
              detail={
                health.status === "ok"
                  ? "Semua sistem normal"
                  : "Ada komponen degraded"
              }
              icon={
                <Server
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
              }
              label="Server API"
              ok={health.status === "ok"}
            />
            <HealthRow
              detail={`${health.database.latency_ms} ms latensi`}
              icon={
                <Database
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
              }
              label="Database"
              ok={health.database.reachable}
            />
            <HealthRow
              detail={`${health.poller.workers} worker`}
              icon={
                <ServerCog
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
              }
              label="Poller"
              ok={health.poller.healthy}
            />
          </>
        )}
      </div>
    </section>
  )
}
