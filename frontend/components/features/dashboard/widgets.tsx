"use client"

import { useCallback, useEffect, useState } from "react"
import {
  CheckCircle2,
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
import { StatusBadge } from "@/components/ui/status-badge"
import { PanelBar } from "@/components/layout/panel"
import { LoadingText } from "@/components/ui/spinner"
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

// Stat strip: one ink-framed panel split into four cells by hairlines instead
// of four floating cards, so the totals read as a single instrument row. The
// first cell is inverted as the anchor; the rest carry a thin tone tab.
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

  const cells = [
    {
      label: "Total device",
      value: String(counts.total),
      hint: "Sedang dipantau",
      tab: "bg-tone-yellow",
      inverted: true,
    },
    {
      label: "Tersedia",
      value: String(counts.up),
      hint: `${availability}% ketersediaan`,
      tab: "bg-success",
    },
    {
      label: "Tidak terjangkau",
      value: String(counts.down),
      hint: "Perlu perhatian",
      tab: "bg-destructive",
    },
    {
      label: "Tidak diketahui",
      value: String(counts.unknown),
      hint: "Belum ada sampel",
      tab: "bg-muted-foreground/50",
    },
  ]

  return (
    <section
      aria-label="Ringkasan device"
      className="border-2 border-border bg-card shadow-brutal"
    >
      <PanelBar
        index="01"
        meta="Polling otomatis tiap 10 detik"
        title="Ringkasan device"
      />
      <dl className="grid grid-cols-2 lg:grid-cols-4">
        {cells.map(({ label, value, hint, tab, inverted }, index) => (
          <div
            className={`relative flex min-w-0 flex-col justify-between gap-6 border-border p-5 ${
              index > 0 ? "border-l-2" : ""
            } ${index === 2 ? "border-l-0" : ""} ${
              index >= 2 ? "border-t-2" : ""
            } lg:border-t-0 lg:border-l-2 ${inverted ? "bg-foreground text-background" : ""}`}
            key={label}
          >
            <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-1.5 ${tab}`} />
            <dt className="flex items-start justify-between gap-2 pt-1">
              <span className="font-mono text-[10px] font-bold tracking-[0.16em] uppercase opacity-70">
                {label}
              </span>
              <span className="font-mono text-[10px] font-bold tabular-nums opacity-40">
                {String(index + 1).padStart(2, "0")}
              </span>
            </dt>
            <dd className="flex flex-wrap items-end justify-between gap-3">
              <span className="font-heading text-3xl leading-none tabular-nums sm:text-5xl">
                {value}
              </span>
              <span className="mb-1 text-right font-mono text-[10px] leading-tight opacity-70">
                {hint}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

// Dense register table: mono data, ink hairlines, no zebra stripes, status as
// an inline dot + word so the row scans left-to-right on one baseline.
export function DeviceTable({
  devices,
  loading,
}: {
  devices: Device[]
  loading: boolean
}) {
  return (
    <section className="border-2 border-border bg-card shadow-brutal">
      <PanelBar
        actions={
          <span className="border-2 border-background/30 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums">
            {devices.length} device
          </span>
        }
        index="02"
        meta="Status diperbarui otomatis tiap 10 detik"
        title="Device dipantau"
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="border-b-2 border-border bg-muted font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
            <tr>
              {["Device", "Host", "Tipe", "Status", "Terakhir", "Interval", "Aktif"].map(
                (heading) => (
                  <th className="px-4 py-3 font-bold whitespace-nowrap" key={heading} scope="col">
                    {heading}
                  </th>
                )
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/30">
            {loading && devices.length === 0 ? (
              <tr>
                <td className="px-4 py-12 text-center text-muted-foreground" colSpan={7}>
                  <LoadingText label="Memuat device…" />
                </td>
              </tr>
            ) : devices.length === 0 ? (
              <tr>
                <td className="px-4 py-12 text-center text-muted-foreground" colSpan={7}>
                  Belum ada device
                </td>
              </tr>
            ) : (
              devices.map((device) => (
                <tr className="transition-colors hover:bg-muted/70" key={device.id}>
                  <td className="px-4 py-3">
                    <span className="font-semibold">{device.name}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {device.config?.host || device.credential_host || "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-mono text-[11px] uppercase text-muted-foreground">
                      {device.kind}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <DeviceStatusBadge status={device.status} />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums">
                    {relativeTime(device.lastSeen)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums">
                    {device.interval_seconds}s
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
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
  value,
}: {
  icon: React.ReactNode
  label: string
  ok: boolean
  detail: string
  value: string
}) {
  const Icon = ok ? CheckCircle2 : XCircle
  return (
    <div className="flex items-center gap-3 border-b border-border/25 px-4 py-3 last:border-b-0">
      <span
        aria-hidden="true"
        className="grid size-8 shrink-0 place-items-center border-2 border-border bg-background"
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{label}</p>
        <p className="font-mono text-[11px] text-muted-foreground">{detail}</p>
      </div>
      <p className="font-mono text-sm font-bold tabular-nums">{value}</p>
      <Icon
        aria-hidden="true"
        className={`size-4 shrink-0 ${ok ? "text-success" : "text-destructive"}`}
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

  const ok = health?.status === "ok"

  return (
    <section className="border-2 border-border bg-card shadow-brutal">
      <PanelBar
        actions={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Muat ulang health"
            className="border-transparent text-background shadow-none hover:border-background/40 hover:bg-background/10"
            disabled={loading}
            onClick={() => void load()}
          >
            <RefreshCw className={loading ? "animate-spin" : ""} />
          </Button>
        }
        index="03"
        meta="Server · database · poller"
        title="Kesehatan sistem"
      />
      {error ? (
        <div className="p-4">
          <Alert variant="destructive">{error}</Alert>
        </div>
      ) : !health ? (
        <div className="px-4 py-6">
          <LoadingText label="Memuat health…" />
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3 border-b-2 border-border px-4 py-2.5">
            <span className="font-mono text-[10px] font-bold tracking-[0.16em] text-muted-foreground uppercase">
              Status keseluruhan
            </span>
            <StatusBadge variant={ok ? "success" : "destructive"}>
              {ok ? "normal" : "degraded"}
            </StatusBadge>
          </div>
          <div>
            <HealthRow
              detail={ok ? "Semua sistem normal" : "Ada komponen degraded"}
              icon={<Server aria-hidden="true" className="size-4" />}
              label="Server API"
              ok={ok}
              value={health.requests ? `${health.requests.per_second.toFixed(1)}/s` : "—"}
            />
            <HealthRow
              detail={`${health.database.latency_ms} ms latensi`}
              icon={<Database aria-hidden="true" className="size-4" />}
              label="Database"
              ok={health.database.reachable}
              value={health.database.reachable ? "siap" : "down"}
            />
            <HealthRow
              detail={`${health.poller.workers} worker`}
              icon={<ServerCog aria-hidden="true" className="size-4" />}
              label="Poller"
              ok={health.poller.healthy}
              value={health.poller.healthy ? "aktif" : "berhenti"}
            />
          </div>
        </>
      )}
    </section>
  )
}
