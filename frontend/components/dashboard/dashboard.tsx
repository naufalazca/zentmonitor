"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"

import {
  fetchDevices,
  type DashboardWidgetType,
  type Device,
  type SimpleDashboardWidget,
} from "@/lib/api"

import { WidgetBoard } from "../base/widget-board"
import { DeviceStats, DeviceTable, HealthWidget } from "./widgets"
import { DashboardGraph } from "./dashboard-graph"

const labels = {
  stats: "Device stats",
  devices: "Monitored devices",
  health: "System health",
} as const

const widgetTypes = ["stats", "devices", "health", "graph"] as const

type BoardWidget = DashboardWidgetType | "graph"

function labelFor(widget: BoardWidget) {
  return widget === "graph"
    ? "Metric graph"
    : widget.startsWith("graph:")
      ? "Metric graph"
      : labels[widget as SimpleDashboardWidget]
}

function toWidget(widget: string): BoardWidget {
  return widget === "graph" ? `graph:default` : (widget as BoardWidget)
}

function newGraphId() {
  return `graph:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function normalize(widgets: BoardWidget[]): BoardWidget[] {
  return widgets.map(toWidget)
}

const focusRing =
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

export function Dashboard() {
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const fetching = useRef(false)
  const hasDevices = useRef(false)

  // Device polling lives here, not in the widgets: the stats cards and the
  // table must share one poll instead of each fetching targets + metrics.
  const loadDevices = useCallback(async () => {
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
    const initial = window.setTimeout(() => void loadDevices(), 0)
    const interval = window.setInterval(() => void loadDevices(), 10000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(interval)
    }
  }, [loadDevices])

  return (
    <WidgetBoard
      description="Susun ulang widget sesuai kebutuhan."
      createWidget={(widget) =>
        (widget === "graph" ? newGraphId() : widget) as BoardWidget
      }
      labelFor={(widget) => labelFor(widget as BoardWidget)}
      labels={labels}
      normalize={normalize}
      page="dashboard"
      renderWidget={(widget, _index, editing) => {
        if (widget.startsWith("graph:")) {
          return (
            <DashboardGraph
              devices={devices}
              id={widget.slice(6)}
              editing={editing}
            />
          )
        }
        switch (widget) {
          case "stats":
            return <DeviceStats devices={devices} />
          case "devices":
            return <DeviceTable devices={devices} loading={loading} />
          case "health":
            return <HealthWidget />
          default:
            return null
        }
      }}
      title="Dashboard"
      toolbar={
        <button
          className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md border bg-background px-3.5 py-2 text-sm font-medium shadow-xs transition-colors hover:bg-accent disabled:opacity-50 ${focusRing}`}
          disabled={loading}
          onClick={() => void loadDevices()}
          type="button"
        >
          <RefreshCw
            aria-hidden="true"
            className={`size-4 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
      }
      before={
        error ? (
          <div
            className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            role="alert"
          >
            {error}
            {stale && " — showing stale data"}
          </div>
        ) : null
      }
      widgets={widgetTypes as readonly BoardWidget[]}
    />
  )
}
