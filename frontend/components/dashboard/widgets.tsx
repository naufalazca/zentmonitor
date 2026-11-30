"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  CheckCircle2,
  CircleHelp,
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

const statusStyles: Record<DeviceStatus, string> = {
  up: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  down: "bg-red-500/10 text-red-700 dark:text-red-400",
  unknown: "bg-muted text-muted-foreground",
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

function StatusBadge({ status }: { status: DeviceStatus }) {
  const Icon =
    status === "up" ? CheckCircle2 : status === "down" ? XCircle : CircleHelp
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium capitalize ${statusStyles[status]}`}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {status}
    </span>
  )
}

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

  return (
    <section
      aria-label="Device summary"
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      <div className="rounded-xl border bg-background p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">Total devices</p>
          <Server aria-hidden="true" className="size-4 text-muted-foreground" />
        </div>
        <p className="mt-3 text-3xl font-semibold tracking-tight">
          {counts.total}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">Currently monitored</p>
      </div>
      <div className="rounded-xl border bg-background p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">Available</p>
          <CheckCircle2 aria-hidden="true" className="size-4 text-emerald-500" />
        </div>
        <p className="mt-3 text-3xl font-semibold tracking-tight text-emerald-600 dark:text-emerald-400">
          {counts.up}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {availability}% availability
        </p>
      </div>
      <div className="rounded-xl border bg-background p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">Unreachable</p>
          <XCircle aria-hidden="true" className="size-4 text-red-500" />
        </div>
        <p className="mt-3 text-3xl font-semibold tracking-tight text-red-600 dark:text-red-400">
          {counts.down}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">Needs attention</p>
      </div>
      <div className="rounded-xl border bg-background p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">Unknown</p>
          <Clock3 aria-hidden="true" className="size-4 text-muted-foreground" />
        </div>
        <p className="mt-3 text-3xl font-semibold tracking-tight">
          {counts.unknown}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Awaiting first check
        </p>
      </div>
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
    <section className="overflow-hidden rounded-xl border bg-background shadow-xs">
      <div className="flex items-center justify-between border-b px-5 py-4">
        <div>
          <h2 className="font-semibold">Monitored devices</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Live status updates every 10 seconds
          </p>
        </div>
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
          {devices.length} devices
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b bg-muted/30 text-xs text-muted-foreground">
            <tr>
              {[
                "Device",
                "Host",
                "Type",
                "Status",
                "Last seen",
                "Interval",
                "Enabled",
              ].map((heading) => (
                <th className="px-5 py-3 font-medium" key={heading} scope="col">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading && devices.length === 0 ? (
              <tr>
                <td
                  className="px-5 py-10 text-center text-muted-foreground"
                  colSpan={7}
                >
                  Loading devices…
                </td>
              </tr>
            ) : devices.length === 0 ? (
              <tr>
                <td
                  className="px-5 py-10 text-center text-muted-foreground"
                  colSpan={7}
                >
                  Belum ada device
                </td>
              </tr>
            ) : (
              devices.map((device) => (
                <tr className="transition-colors hover:bg-muted/20" key={device.id}>
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-3">
                      <span
                        className={`size-2 rounded-full ${device.status === "up" ? "bg-emerald-500" : device.status === "down" ? "bg-red-500" : "bg-muted-foreground/40"}`}
                      />
                      <span className="font-medium">{device.name}</span>
                    </div>
                  </td>
                  <td className="px-5 py-4 font-mono text-xs text-muted-foreground">
                    {device.config?.host || "—"}
                  </td>
                  <td className="px-5 py-4">
                    <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium uppercase">
                      {device.kind}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge status={device.status} />
                  </td>
                  <td className="px-5 py-4 text-muted-foreground">
                    {relativeTime(device.lastSeen)}
                  </td>
                  <td className="px-5 py-4 text-muted-foreground">
                    {device.interval_seconds}s
                  </td>
                  <td className="px-5 py-4 text-muted-foreground">
                    {device.enabled ? "Yes" : "No"}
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
    <div className="flex items-center justify-between gap-3 rounded-md border px-4 py-3">
      <div className="flex items-center gap-3">
        {icon}
        <div>
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{detail}</p>
        </div>
      </div>
      <Icon
        aria-hidden="true"
        className={`size-4 ${ok ? "text-emerald-500" : "text-red-500"}`}
      />
      <span className="sr-only">{ok ? "healthy" : "unhealthy"}</span>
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
    <section className="rounded-xl border bg-background shadow-xs">
      <div className="flex items-center justify-between border-b px-5 py-4">
        <div>
          <h2 className="font-semibold">System health</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Server, database and poller snapshot
          </p>
        </div>
        <button
          aria-label="Refresh health"
          className="inline-flex items-center justify-center gap-2 rounded-md border bg-background px-3 py-2 text-sm font-medium shadow-xs transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
          disabled={loading}
          onClick={() => void load()}
          type="button"
        >
          <RefreshCw
            aria-hidden="true"
            className={`size-4 ${loading ? "animate-spin" : ""}`}
          />
          <span className="sr-only sm:not-sr-only">Refresh</span>
        </button>
      </div>
      <div className="space-y-3 p-5">
        {error ? (
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
        ) : !health ? (
          <p className="text-sm text-muted-foreground">Loading health…</p>
        ) : (
          <>
            <HealthRow
              detail={health.status === "ok" ? "Semua sistem normal" : "Ada komponen degraded"}
              icon={<Server aria-hidden="true" className="size-4 text-muted-foreground" />}
              label="API server"
              ok={health.status === "ok"}
            />
            <HealthRow
              detail={`${health.database.latency_ms} ms latency`}
              icon={<Database aria-hidden="true" className="size-4 text-muted-foreground" />}
              label="Database"
              ok={health.database.reachable}
            />
            <HealthRow
              detail={`${health.poller.workers} workers`}
              icon={<ServerCog aria-hidden="true" className="size-4 text-muted-foreground" />}
              label="Poller"
              ok={health.poller.healthy}
            />
          </>
        )}
      </div>
    </section>
  )
}
