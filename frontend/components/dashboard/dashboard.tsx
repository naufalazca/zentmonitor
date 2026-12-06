"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"

import {
  fetchDevices,
  fetchUsers,
  type Device,
  type PageWidget,
  type User,
} from "@/lib/api"
import { useSession } from "@/hooks/use-session"

import { WidgetBoard } from "../base/widget-board"
import { DeviceStats, DeviceTable, HealthWidget } from "./widgets"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { DashboardGraph, defaultGraphConfig } from "./dashboard-graph"
import {
  MetricRangeControls,
  RANGE_OPTIONS,
} from "@/components/graph/metric-range-controls"

const labels = {
  stats: "Ringkasan device",
  devices: "Device dipantau",
  health: "Kesehatan sistem",
  graph: "Grafik metrik",
  card: "Kartu metrik",
} as const

const widgetTypes: PageWidget[] = [
  { id: "stats", type: "stats" },
  { id: "devices", type: "devices" },
  { id: "health", type: "health" },
  { id: "graph", type: "graph" },
  { id: "card", type: "card" },
]

function labelFor(widget: PageWidget) {
  return labels[widget.type as keyof typeof labels] ?? widget.type
}

// crypto.randomUUID only exists in secure contexts (HTTPS/localhost), so fall
// back for plain-HTTP LAN deployments where the widget must still be addable.
function newWidgetId(prefix: "graph" | "card") {
  const uuid =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}:${uuid}`
}

const configurable = new Set(["graph", "card"])

// normalize repairs saved rows: the old bare "graph" entry gets a stable id
// derived from its position, so it is unique per widget and does not remount on
// every load. Legacy configs may lack the newer fields (metrics, devices), so
// merge the defaults under whatever was stored and fold a flat single-device
// config into the devices list instead of trusting it whole.
function normalize(widgets: PageWidget[]): PageWidget[] {
  return widgets.map((widget, index) => {
    if (!configurable.has(widget.type)) return widget
    const prefix = widget.type
    const id =
      widget.id.startsWith(`${prefix}:`) && widget.id !== `${prefix}:`
        ? widget.id
        : `${prefix}:legacy-${index}`
    const merged = { ...defaultGraphConfig, ...widget.config }
    if (!merged.devices?.length) {
      merged.devices = merged.deviceId
        ? [
            {
              deviceId: merged.deviceId,
              metrics: merged.metrics ?? [],
              groups: merged.groups ?? [],
              interfaces: merged.interfaces ?? [],
            },
          ]
        : []
    }
    // Drop the legacy flat fields so the next Save writes only the new shape.
    delete merged.deviceId
    delete merged.metrics
    delete merged.groups
    delete merged.interfaces
    return { ...widget, id, config: merged }
  })
}

export function Dashboard() {
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const session = useSession()
  const isSuperadmin = session?.role === "superadmin"
  // "" means the caller's own dashboard; any other value is a user whose
  // dashboard a superadmin is arranging for them.
  const [targetUser, setTargetUser] = useState("")
  const [users, setUsers] = useState<User[]>([])
  // One range for the whole page: every metric widget shows the same window.
  // Deliberately not persisted and not part of any widget's config, so widgets
  // never disagree and a saved layout does not carry stale range values.
  const [rangeMs, setRangeMs] = useState<number>(RANGE_OPTIONS[1].value)
  // Bucket the backend actually used, reported by whichever widget fetched
  // last. It is derived from range server-side, so any widget can speak for all.
  const [intervalSeconds, setIntervalSeconds] = useState<
    number | undefined
  >(undefined)
  const fetching = useRef(false)
  const hasDevices = useRef(false)

  const userItems = useMemo(
    () => ({
      self: "Dashboard saya",
      ...Object.fromEntries(users.map((user) => [user.id, user.username])),
    }),
    [users]
  )

  // When a superadmin arranges another user's dashboard, the device pickers and
  // device widgets must only see that user's corporate devices. A user without a
  // corporate (manager/superadmin) or "self" sees everything, matching the
  // backend's corporateScope. Otherwise the layout could reference devices the
  // user cannot access.
  const visibleDevices = useMemo(() => {
    if (!targetUser) return devices
    const corporateId = users.find(
      (user) => user.id === targetUser
    )?.corporate_id
    if (!corporateId) return devices
    return devices.filter((device) => device.corporate_id === corporateId)
  }, [devices, users, targetUser])

  useEffect(() => {
    if (!isSuperadmin) return
    let active = true
    fetchUsers()
      .then((list) => {
        if (active) setUsers(list)
      })
      .catch(() => {
        if (active) setUsers([])
      })
    return () => {
      active = false
    }
  }, [isSuperadmin])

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
      description={
        isSuperadmin
          ? "Atur tata letak dashboard untuk pengguna yang dipilih."
          : "Susun ulang widget sesuai kebutuhan."
      }
      editable={isSuperadmin}
      userId={targetUser || undefined}
      key={targetUser || "self"}
      createWidget={(widget) =>
        configurable.has(widget.type)
          ? {
              id: newWidgetId(widget.type as "graph" | "card"),
              type: widget.type,
              config: defaultGraphConfig,
            }
          : { id: widget.type, type: widget.type }
      }
      labelFor={labelFor}
      labels={labels}
      normalize={normalize}
      summary={(shown) => {
        let devices = 0
        let metrics = 0
        for (const widget of shown) {
          if (!configurable.has(widget.type)) continue
          for (const entry of widget.config?.devices ?? []) {
            if (!entry.deviceId) continue
            devices += 1
            metrics += entry.metrics?.length ?? 0
          }
        }
        if (!devices) return null
        return `${devices} device · ${metrics} metrik`
      }}
      page="dashboard"
      repeatableTypes={["graph", "card"]}
      renderWidget={(widget, _index, editing, updateWidget) => {
        if (configurable.has(widget.type)) {
          return (
            <DashboardGraph
              config={{ ...defaultGraphConfig, ...widget.config }}
              devices={visibleDevices}
              editing={editing}
              id={widget.id}
              onConfigChange={(config) => {
                updateWidget(widget.id, { config })
              }}
              onInterval={setIntervalSeconds}
              rangeMs={rangeMs}
              template={widget.type as "graph" | "card"}
            />
          )
        }
        switch (widget.type) {
          case "stats":
            return <DeviceStats devices={visibleDevices} />
          case "devices":
            return <DeviceTable devices={visibleDevices} loading={loading} />
          case "health":
            return <HealthWidget />
          default:
            return null
        }
      }}
      title="Dashboard"
      toolbar={
        <>
          <MetricRangeControls
            idPrefix="dashboard"
            intervalSeconds={intervalSeconds}
            onRangeChange={setRangeMs}
            rangeMs={rangeMs}
          />
          {isSuperadmin && (
            <Select
              items={userItems}
              value={targetUser || "self"}
              onValueChange={(value) => {
                setTargetUser(value === "self" ? "" : (value ?? "self"))
              }}
            >
              <SelectTrigger className="min-h-11" aria-label="Pilih pengguna">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="self">Dashboard saya</SelectItem>
                {users.map((user) => (
                  <SelectItem key={user.id} value={user.id}>
                    {user.username}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            variant="outline"
            className="min-h-11"
            disabled={loading}
            onClick={() => void loadDevices()}
          >
            <RefreshCw
              aria-hidden="true"
              className={loading ? "animate-spin" : ""}
            />
            Muat ulang
          </Button>
        </>
      }
      before={
        error ? (
          <Alert variant="destructive">
            {error}
            {stale && " — menampilkan data lama"}
          </Alert>
        ) : null
      }
      widgets={widgetTypes}
    />
  )
}
