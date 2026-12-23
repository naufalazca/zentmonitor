"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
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
import { cn } from "@/lib/utils"

const statusVariants = {
  up: "success",
  down: "destructive",
  unknown: "muted",
} as const

type DeviceFilter = "all" | DeviceStatus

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

// Stat strip: flat Swiss-editorial brutal panel split into four hairline cells
// with thin top accent bars so the masthead stays the sole elevated element.
export function DeviceStats({
  devices,
  index = "01",
}: {
  devices: Device[]
  index?: string
}) {
  const counts = {
    total: devices.length,
    up: devices.filter((device) => device.status === "up").length,
    down: devices.filter((device) => device.status === "down").length,
    unknown: devices.filter((device) => device.status === "unknown").length,
  }
  const availability = counts.total
    ? Math.round((counts.up / counts.total) * 1000) / 10
    : 0

  const cells = [
    {
      label: "Total device",
      value: String(counts.total),
      hint: "Sedang dipantau",
      tab: "bg-primary",
      valueClass: "text-foreground",
    },
    {
      label: "Tersedia",
      value: String(counts.up),
      hint: `${availability}% ketersediaan`,
      tab: "bg-success",
      valueClass: "text-foreground",
    },
    {
      label: "Tidak terjangkau",
      value: String(counts.down),
      hint: counts.down > 0 ? "Perlu perhatian" : "Tidak ada gangguan",
      tab: "bg-destructive",
      valueClass: counts.down > 0 ? "text-destructive" : "text-foreground",
    },
    {
      label: "Tidak diketahui",
      value: String(counts.unknown),
      hint: "Belum ada sampel",
      tab: "bg-muted-foreground/50",
      valueClass:
        counts.unknown > 0 ? "text-foreground" : "text-muted-foreground",
    },
  ]

  return (
    <section
      aria-label="Ringkasan device"
      className="border-2 border-border bg-card"
    >
      <PanelBar
        index={index}
        meta="Polling otomatis tiap 10 detik"
        title="Ringkasan device"
      />
      <dl className="grid grid-cols-2 lg:grid-cols-4">
        {cells.map(({ label, value, hint, tab, valueClass }, cellIndex) => (
          <div
            className={cn(
              "relative flex min-w-0 flex-col justify-between gap-4 border-border p-4 sm:p-5",
              cellIndex % 2 === 1 && "border-l-2",
              cellIndex >= 2 && "border-t-2 lg:border-t-0",
              cellIndex > 0 && "lg:border-l-2"
            )}
            key={label}
          >
            <span
              aria-hidden="true"
              className={cn("absolute inset-x-0 top-0 h-1", tab)}
            />
            <dt className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-xs font-semibold text-muted-foreground">
                {label}
              </span>
              <span className="font-mono text-[10px] font-bold text-muted-foreground/60 tabular-nums">
                {String(cellIndex + 1).padStart(2, "0")}
              </span>
            </dt>
            <dd className="flex flex-wrap items-baseline justify-between gap-2">
              <span
                className={cn(
                  "font-heading text-3xl leading-none tabular-nums sm:text-4xl",
                  valueClass
                )}
              >
                {value}
              </span>
              <span className="text-xs text-muted-foreground">{hint}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

// Dense register table with quick status filter chips: Figtree names for easy
// scanning, Geist Mono tabular numbers strictly for host, timestamp, and poll
// interval.
export function DeviceTable({
  devices,
  loading,
  index = "02",
}: {
  devices: Device[]
  loading: boolean
  index?: string
}) {
  const [filter, setFilter] = useState<DeviceFilter>("all")

  const counts = useMemo(
    () => ({
      all: devices.length,
      up: devices.filter((device) => device.status === "up").length,
      down: devices.filter((device) => device.status === "down").length,
      unknown: devices.filter((device) => device.status === "unknown").length,
    }),
    [devices]
  )

  const filteredDevices = useMemo(
    () =>
      filter === "all"
        ? devices
        : devices.filter((device) => device.status === filter),
    [devices, filter]
  )

  const filterOptions: { key: DeviceFilter; label: string; count: number }[] = [
    { key: "all", label: "Semua", count: counts.all },
    { key: "up", label: "Up", count: counts.up },
    { key: "down", label: "Down", count: counts.down },
    ...(counts.unknown > 0 || filter === "unknown"
      ? [{ key: "unknown" as const, label: "Unknown", count: counts.unknown }]
      : []),
  ]

  return (
    <section className="border-2 border-border bg-card">
      <PanelBar
        actions={
          <div
            aria-label="Filter status device"
            className="flex flex-wrap items-center gap-1"
            role="group"
          >
            {filterOptions.map((opt) => {
              const active = filter === opt.key
              return (
                <button
                  aria-pressed={active}
                  className={cn(
                    "inline-flex min-h-8 items-center gap-1.5 border-2 px-2.5 font-mono text-[10px] font-bold uppercase transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11",
                    active
                      ? "border-border bg-foreground text-background"
                      : "border-border/40 bg-background text-muted-foreground hover:border-border hover:text-foreground"
                  )}
                  key={opt.key}
                  onClick={() => setFilter(opt.key)}
                  type="button"
                >
                  {opt.key === "up" && (
                    <span
                      aria-hidden="true"
                      className="size-1.5 bg-success"
                    />
                  )}
                  {opt.key === "down" && (
                    <span
                      aria-hidden="true"
                      className="size-1.5 bg-destructive"
                    />
                  )}
                  {opt.label}
                  <span
                    className={cn(
                      "tabular-nums",
                      active ? "opacity-75" : "text-muted-foreground"
                    )}
                  >
                    {opt.count}
                  </span>
                </button>
              )
            })}
          </div>
        }
        index={index}
        meta="Status diperbarui otomatis tiap 10 detik"
        title="Device dipantau"
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="border-b-2 border-border/30 bg-muted text-xs font-bold text-muted-foreground">
            <tr>
              {[
                "Device",
                "Host",
                "Tipe",
                "Status",
                "Terakhir",
                "Interval",
                "Aktif",
              ].map((heading) => (
                <th
                  className="px-4 py-2.5 font-bold whitespace-nowrap"
                  key={heading}
                  scope="col"
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/20">
            {loading && devices.length === 0 ? (
              <tr>
                <td
                  className="px-4 py-12 text-center text-muted-foreground"
                  colSpan={7}
                >
                  <LoadingText label="Memuat device…" />
                </td>
              </tr>
            ) : devices.length === 0 ? (
              <tr>
                <td
                  className="px-4 py-12 text-center text-muted-foreground"
                  colSpan={7}
                >
                  Belum ada device
                </td>
              </tr>
            ) : filteredDevices.length === 0 ? (
              <tr>
                <td
                  className="px-4 py-10 text-center text-muted-foreground"
                  colSpan={7}
                >
                  <p className="text-sm">
                    Tidak ada device dengan status{" "}
                    <span className="font-semibold text-foreground uppercase">
                      {filter}
                    </span>
                    .
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => setFilter("all")}
                  >
                    Tampilkan semua
                  </Button>
                </td>
              </tr>
            ) : (
              filteredDevices.map((device) => (
                <tr
                  className={cn(
                    "transition-colors hover:bg-muted/60",
                    device.status === "down" && "bg-destructive/[0.06]"
                  )}
                  key={device.id}
                >
                  <td className="px-4 py-3 font-semibold">{device.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums">
                    {device.config?.host || device.credential_host || "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-mono text-[11px] text-muted-foreground uppercase">
                      {device.kind}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <DeviceStatusBadge status={device.status} />
                  </td>
                  <td
                    className={cn(
                      "px-4 py-3 font-mono text-xs tabular-nums",
                      device.status === "down"
                        ? "font-semibold text-destructive"
                        : "text-muted-foreground"
                    )}
                  >
                    {relativeTime(device.lastSeen)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums">
                    {device.interval_seconds}s
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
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
    <div className="flex items-center gap-3 border-b border-border/20 px-4 py-3 last:border-b-0">
      <span
        aria-hidden="true"
        className="grid size-8 shrink-0 place-items-center border-2 border-border/40 bg-muted/60 text-foreground"
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-tight">{label}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
      </div>
      <p
        className={cn(
          "font-mono text-xs font-bold tabular-nums",
          ok ? "text-foreground" : "text-destructive"
        )}
      >
        {value}
      </p>
      <Icon
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0",
          ok ? "text-success" : "text-destructive"
        )}
      />
      <span className="sr-only">{ok ? "sehat" : "bermasalah"}</span>
    </div>
  )
}

export function HealthWidget({ index = "03" }: { index?: string }) {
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
    <section className="border-2 border-border bg-card">
      <PanelBar
        actions={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Muat ulang health"
            className="text-muted-foreground hover:text-foreground pointer-coarse:size-11"
            disabled={loading}
            onClick={() => void load()}
          >
            <RefreshCw className={loading ? "animate-spin" : ""} />
          </Button>
        }
        index={index}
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
          <div className="flex items-center justify-between gap-3 border-b-2 border-border/25 bg-muted/50 px-4 py-2.5">
            <span className="text-xs font-semibold text-muted-foreground">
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
              value={
                health.requests
                  ? `${health.requests.per_second.toFixed(1)}/s`
                  : "—"
              }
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
