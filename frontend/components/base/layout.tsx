"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  CheckCircle2,
  CircleHelp,
  Clock3,
  RefreshCw,
  Server,
  XCircle,
} from "lucide-react"

import { Header } from "@/components/base/header"
import { Sidebar } from "@/components/base/sidebar"
import { fetchDevices, type Device, type DeviceStatus } from "@/lib/api"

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

export function Layout() {
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const fetching = useRef(false)
  const hasDevices = useRef(false)

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    try {
      const nextDevices = await fetchDevices()
      setDevices(nextDevices)
      hasDevices.current = nextDevices.length > 0
      setError(null)
      setStale(false)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to load devices"
      )
      setStale(hasDevices.current)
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
    <div className="min-h-svh bg-muted/30">
      <Header />
      <div className="flex">
        <Sidebar />
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10">
          <div className="mx-auto w-full max-w-[1600px] space-y-7">
            <header className="flex justify-end">
              <button
                className="inline-flex items-center justify-center gap-2 rounded-md border bg-background px-3.5 py-2 text-sm font-medium shadow-xs transition-colors hover:bg-accent disabled:opacity-50"
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw
                  className={`size-4 ${loading ? "animate-spin" : ""}`}
                />{" "}
                Refresh
              </button>
            </header>

            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                {error}
                {stale && " — showing stale data"}
              </div>
            )}

            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border bg-background p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-muted-foreground">Total devices</p>
                  <Server className="size-4 text-muted-foreground" />
                </div>
                <p className="mt-3 text-3xl font-semibold tracking-tight">
                  {counts.total}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Currently monitored
                </p>
              </div>
              <div className="rounded-xl border bg-background p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-muted-foreground">Available</p>
                  <CheckCircle2 className="size-4 text-emerald-500" />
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
                  <XCircle className="size-4 text-red-500" />
                </div>
                <p className="mt-3 text-3xl font-semibold tracking-tight text-red-600 dark:text-red-400">
                  {counts.down}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Needs attention
                </p>
              </div>
              <div className="rounded-xl border bg-background p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-muted-foreground">Unknown</p>
                  <Clock3 className="size-4 text-muted-foreground" />
                </div>
                <p className="mt-3 text-3xl font-semibold tracking-tight">
                  {counts.unknown}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Awaiting first check
                </p>
              </div>
            </section>

            <section className="overflow-hidden rounded-xl border bg-background shadow-xs">
              <div className="flex items-center justify-between border-b px-5 py-4">
                <div>
                  <h2 className="font-semibold">Monitored devices</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Live status updates every 10 seconds
                  </p>
                </div>
                <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
                  {counts.total} devices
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
                        <th className="px-5 py-3 font-medium" key={heading}>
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
                        <tr
                          className="transition-colors hover:bg-muted/20"
                          key={device.id}
                        >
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
          </div>
        </main>
      </div>
    </div>
  )
}
