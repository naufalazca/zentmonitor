"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Activity, RefreshCw, Users } from "lucide-react"

import {
  fetchDevices,
  fetchUsers,
  type Device,
  type PageWidget,
  type User,
} from "@/lib/api"
import { useSession } from "@/hooks/use-session"

import { WidgetBoard } from "@/components/layout/widget-board"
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
} from "@/components/features/sensors/metric-range-controls"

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

function clock(value: Date | null) {
  return value
    ? value.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    : "—"
}

// DashboardHero is the page masthead: uptime-at-a-glance on one ink baseline
// row, so ops can read fleet health before scrolling to a single widget.
function DashboardHero({
  devices,
  loading,
  syncedAt,
  scope,
}: {
  devices: Device[]
  loading: boolean
  syncedAt: Date | null
  scope: string
}) {
  const up = devices.filter((device) => device.status === "up").length
  const down = devices.filter((device) => device.status === "down").length
  const availability = devices.length
    ? Math.round((up / devices.length) * 100)
    : null
  const urgent = down > 0

  return (
    <section className="border-2 border-border bg-card shadow-brutal-lg">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b-2 border-border bg-primary px-4 py-2 text-primary-foreground">
        <p className="flex items-center gap-2 font-mono text-[10px] font-bold tracking-[0.18em] uppercase">
          <Activity aria-hidden="true" className="size-3.5" />
          Konsol operasi · {scope}
        </p>
        <p className="flex items-center gap-2 font-mono text-[10px] font-bold tracking-[0.18em] uppercase">
          <span
            aria-hidden="true"
            className={`size-2 ${loading ? "animate-pulse bg-foreground" : "bg-success"}`}
          />
          {loading ? "Menghubungkan…" : `Sinkron ${clock(syncedAt)}`}
        </p>
      </div>

      <div className="grid items-end gap-6 p-5 sm:p-7 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <h1 className="font-heading text-4xl leading-none tracking-tight uppercase sm:text-5xl">
            Dashboard
          </h1>
          <p className="mt-3 max-w-prose font-mono text-xs leading-relaxed text-muted-foreground">
            Status seluruh device yang Anda pantau, satu tampilan. Angka
            diperbarui otomatis dari polling terakhir.
          </p>
          <dl className="mt-6 flex flex-wrap gap-2">
            {[
              ["Total", devices.length],
              ["Up", up],
              ["Down", down],
              ["Unknown", devices.length - up - down],
            ].map(([label, value]) => (
              <div
                className="flex items-baseline gap-2 border-2 border-border bg-background px-3 py-1.5"
                key={label as string}
              >
                <dt className="font-mono text-[10px] font-bold tracking-[0.14em] text-muted-foreground uppercase">
                  {label}
                </dt>
                <dd className="font-heading text-lg leading-none tabular-nums">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="flex items-end gap-3">
          <div
            aria-hidden="true"
            className={`grid size-14 place-items-center border-2 border-border text-2xl font-bold shadow-brutal-sm ${
              urgent
                ? "bg-destructive text-destructive-foreground"
                : "bg-success text-success-foreground"
            }`}
          >
            {urgent ? "!" : "✓"}
          </div>
          <div>
            <p className="font-mono text-[10px] font-bold tracking-[0.18em] text-muted-foreground uppercase">
              Ketersediaan armada
            </p>
            <p className="font-heading text-6xl leading-none tabular-nums">
              {availability === null ? "—" : availability}
              <span className="ml-1 text-xl">%</span>
            </p>
            <p className="mt-1 font-mono text-[11px] font-semibold">
              {devices.length === 0
                ? "Belum ada device"
                : urgent
                  ? `${down} device perlu perhatian`
                  : "Semua device terjangkau"}
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}

export function Dashboard() {
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [syncedAt, setSyncedAt] = useState<Date | null>(null)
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
      setSyncedAt(new Date())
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

  const scope = targetUser
    ? (users.find((user) => user.id === targetUser)?.username ?? "pengguna")
    : "armada saya"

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
      hero={
        <DashboardHero
          devices={visibleDevices}
          loading={loading && !stale}
          scope={scope}
          syncedAt={syncedAt}
        />
      }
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
                <Users aria-hidden="true" />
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
