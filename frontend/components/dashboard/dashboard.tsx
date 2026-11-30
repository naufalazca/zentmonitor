"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"

import {
  fetchDevices,
  type Device,
  type PageWidget,
} from "@/lib/api"
import { useSession } from "@/hooks/use-session"

import { WidgetBoard } from "../base/widget-board"
import { DeviceStats, DeviceTable, HealthWidget } from "./widgets"
import { DashboardGraph, defaultGraphConfig } from "./dashboard-graph"

const labels = {
  stats: "Device stats",
  devices: "Monitored devices",
  health: "System health",
  graph: "Metric graph",
} as const

const widgetTypes: PageWidget[] = [
  { id: "stats", type: "stats" },
  { id: "devices", type: "devices" },
  { id: "health", type: "health" },
  { id: "graph", type: "graph" },
]

function labelFor(widget: PageWidget) {
  return labels[widget.type as keyof typeof labels] ?? widget.type
}

// crypto.randomUUID only exists in secure contexts (HTTPS/localhost), so fall
// back for plain-HTTP LAN deployments where the widget must still be addable.
function newGraphId() {
  const uuid =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  return `graph:${uuid}`
}

// normalize repairs legacy rows: the old bare "graph" entry gets a stable id
// derived from its position, so it is unique per widget and does not remount on
// every load. A graph entry without config gets the empty default.
function normalize(widgets: PageWidget[]): PageWidget[] {
  return widgets.map((widget, index) => {
    if (widget.type !== "graph") return widget
    const id =
      widget.id.startsWith("graph:") && widget.id !== "graph:"
        ? widget.id
        : `graph:legacy-${index}`
    return { ...widget, id, config: widget.config ?? defaultGraphConfig }
  })
}

const focusRing =
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

export function Dashboard() {
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const session = useSession()
  const canEditLayout =
    session?.role === "superadmin" || session?.role === "manager"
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
      editable={canEditLayout}
      createWidget={(widget) =>
        widget.type === "graph"
          ? { id: newGraphId(), type: "graph", config: defaultGraphConfig }
          : { id: widget.type, type: widget.type }
      }
      labelFor={labelFor}
      labels={labels}
      normalize={normalize}
      page="dashboard"
      repeatableTypes={["graph"]}
      renderWidget={(widget, _index, editing, updateWidget) => {
        if (widget.type === "graph") {
          return (
            <DashboardGraph
              config={widget.config ?? defaultGraphConfig}
              devices={devices}
              editing={editing}
              id={widget.id}
              onConfigChange={(config) => {
                updateWidget(widget.id, { config })
              }}
            />
          )
        }
        switch (widget.type) {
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
      widgets={widgetTypes}
    />
  )
}
