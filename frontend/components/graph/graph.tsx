"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"

import {
  fetchAvailableMetrics,
  fetchDevices,
  fetchMetrics,
  type Device,
  type GraphWidgetType,
  type Metric,
  type MetricGroup,
} from "@/lib/api"

import { WidgetBoard } from "../base/widget-board"

import {
  ChartGrid,
  formatBytes,
  hiddenMetrics,
  isTotalBytes,
  opticalMetrics,
  type ChartSpec,
} from "./chart"
import { buildSystemCharts } from "./system_graph"
import { buildCpuCharts } from "./cpu_graph"
import { buildMemoryCharts } from "./memory_graph"
import { buildInterfaceCharts } from "./interface_graph"
import { buildHealthCharts } from "./health_graph"
import { buildOltCards, buildOltCharts } from "./olt_graph"
import { buildOtherCharts } from "./other_graph"

const ranges = [
  { label: "1h", value: 60 * 60 * 1000 },
  { label: "6h", value: 6 * 60 * 60 * 1000 },
  { label: "24h", value: 24 * 60 * 60 * 1000 },
] as const

const graphWidgetTypes: GraphWidgetType[] = ["charts", "olt", "memory"]

const graphLabels: Record<GraphWidgetType, string> = {
  charts: "Metric charts",
  olt: "OLT summary",
  memory: "Memory capacity",
}

// formatSpeed turns a bit/s value into a human Gbps/Mbps label.
function formatSpeed(bps: number): string {
  if (bps >= 1000000000) return `${(bps / 1000000000).toFixed(0)} Gbps`
  if (bps >= 1000000) return `${(bps / 1000000).toFixed(0)} Mbps`
  return `${bps} bps`
}

const builders: Record<string, (points: Metric[]) => ChartSpec[]> = {
  system: buildSystemCharts,
  cpu: buildCpuCharts,
  memory: buildMemoryCharts,
  health: buildHealthCharts,
  olt: buildOltCharts,
  other: buildOtherCharts,
}

export function Graph() {
  const [devices, setDevices] = useState<Device[]>([])
  const [targetId, setTargetId] = useState("")
  const [available, setAvailable] = useState<MetricGroup[]>([])
  const [selectedGroups, setSelectedGroups] = useState<string[]>([])
  const [selectedInterfaces, setSelectedInterfaces] = useState<string[]>([])
  const [onuSearch, setOnuSearch] = useState("")
  const [points, setPoints] = useState<Metric[]>([])
  const [range, setRange] = useState(ranges[0].value)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const requestId = useRef(0)
  const pointsRef = useRef<Metric[]>([])
  useEffect(() => {
    pointsRef.current = points
  }, [points])

  const load = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    const to = new Date()
    try {
      const nextDevices = await fetchDevices()
      if (id !== requestId.current) return
      setDevices(nextDevices)
      const selected = targetId || nextDevices[0]?.id
      if (!selected) {
        setAvailable([])
        setPoints([])
        return
      }
      if (!targetId) setTargetId(selected)
      const nextAvailable = await fetchAvailableMetrics(selected)
      if (id !== requestId.current) return
      const names = nextAvailable.flatMap((group) =>
        group.metrics
          .map((metric) => metric.name)
          .filter((metric) => !hiddenMetrics.has(metric))
      )
      const historical = await fetchMetrics({
        targetId: selected,
        metric: names,
        from: new Date(to.getTime() - range).toISOString(),
        to: to.toISOString(),
        limit: 5000,
      })
      if (id !== requestId.current) return
      setAvailable(nextAvailable)
      setSelectedGroups((current) =>
        current.length
          ? current.filter((name) =>
              nextAvailable.some((group) => group.group === name)
            )
          : []
      )
      setPoints(historical)
      setError(null)
      setStale(false)
    } catch (reason) {
      if (id !== requestId.current) return
      setError(
        reason instanceof Error ? reason.message : "Unable to load graph data"
      )
      setStale(pointsRef.current.length > 0)
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [range, targetId])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const metricGroups = useMemo(() => {
    const map = new Map<string, string>()
    for (const group of available)
      for (const metric of group.metrics) map.set(metric.name, group.group)
    return map
  }, [available])
  const availableGroups = available.map((group) => ({
    group: group.group,
    label: group.label,
  }))
  // Interface list comes from the device config (allowlist + labels) so edits in
  // the device dialog reflect here. Metrics are only a fallback for legacy
  // devices whose config predates the stored allowlist — never a source of
  // interfaces that are no longer monitored.
  const interfaces = useMemo(() => {
    const seen = new Map<string, string>()
    const device = devices.find((item) => item.id === targetId)
    const labels = (device?.config?.interface_labels ?? {}) as Record<
      string,
      string
    >
    const configHasSelection =
      Array.isArray(device?.config?.interfaces) ||
      Object.keys(labels).length > 0
    for (const id of device?.config?.interfaces ?? []) {
      seen.set(id, labels[id] || `Interface ${id}`)
    }
    if (!configHasSelection) {
      for (const point of points) {
        if (metricGroups.get(point.metric) !== "interfaces") continue
        const pointLabels = point.labels ?? {}
        if (pointLabels.ifIndex === undefined) continue
        const id = String(pointLabels.ifIndex)
        if (seen.has(id)) continue
        seen.set(
          id,
          typeof pointLabels.name === "string" && pointLabels.name
            ? pointLabels.name
            : `Interface ${id}`
        )
      }
    }
    return [...seen.entries()].sort(([a], [b]) => Number(a) - Number(b))
  }, [points, metricGroups, devices, targetId])
  const statuses = useMemo(() => {
    const latest = new Map<string, Metric>()
    for (const point of points) {
      if (point.metric !== "ifOperStatus") continue
      const id = String(point.labels?.ifIndex ?? "")
      if (!id || !selectedInterfaces.includes(id)) continue
      const current = latest.get(id)
      if (!current || Date.parse(point.ts) > Date.parse(current.ts))
        latest.set(id, point)
    }
    return [...latest.entries()]
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([id, point]) => ({
        id,
        label:
          interfaces.find(([interfaceId]) => interfaceId === id)?.[1] ??
          `Interface ${id}`,
        up: point.value === 1,
      }))
  }, [points, selectedInterfaces, interfaces])
  const speeds = useMemo(() => {
    // ifHighSpeed (already converted to bps by backend) wins; ifSpeed is the
    // 32-bit fallback that saturates near 4.29 Gbps on 10G+ links.
    const latest = new Map<string, { point: Metric; high: boolean }>()
    for (const point of points) {
      if (point.metric !== "ifSpeed" && point.metric !== "ifHighSpeed") continue
      const id = String(point.labels?.ifIndex ?? "")
      if (!id || !selectedInterfaces.includes(id)) continue
      const high = point.metric === "ifHighSpeed"
      const current = latest.get(id)
      if (
        !current ||
        (high && !current.high) ||
        (high === current.high &&
          Date.parse(point.ts) > Date.parse(current.point.ts))
      )
        latest.set(id, { point, high })
    }
    return [...latest.entries()]
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([id, { point }]) => ({
        id,
        label:
          interfaces.find(([interfaceId]) => interfaceId === id)?.[1] ??
          `Interface ${id}`,
        speed: point.value,
      }))
  }, [points, selectedInterfaces, interfaces])
  const reachable = useMemo(() => {
    const latest = points
      .filter((point) => point.metric === "icmp.up")
      .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0]
    return latest?.value === 1
  }, [points])
  const hasReachable = points.some((point) => point.metric === "icmp.up")
  const healthStates = useMemo(() => {
    const metrics = ["mtxrHlPowerSupplyState", "mtxrHlBackupPowerSupplyState"]
    return metrics.flatMap((metric) => {
      const latest = points
        .filter((point) => point.metric === metric)
        .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0]
      return latest
        ? [{ label: latest.display || metric, value: latest.value }]
        : []
    })
  }, [points])
  const capacities = useMemo(() => {
    const latest = new Map<string, Metric>()
    for (const point of points) {
      if (!isTotalBytes(point.metric)) continue
      const labels = point.labels ?? {}
      if (labels.name === undefined) continue
      const key = `${String(labels.name)}|${point.metric.replace(/(?:Total|Used)Bytes$/, "")}`
      const current = latest.get(key)
      if (!current || Date.parse(point.ts) > Date.parse(current.ts))
        latest.set(key, point)
    }
    const volumes = new Map<
      string,
      { name: string; total?: number; used?: number }
    >()
    for (const [key, point] of latest) {
      const name = key.split("|")[0]
      const entry = volumes.get(key) ?? { name }
      if (point.metric.endsWith("TotalBytes")) entry.total = point.value
      else entry.used = point.value
      volumes.set(key, entry)
    }
    return [...volumes.values()].sort((a, b) =>
      (a.total ?? 0) < (b.total ?? 0) ? 1 : -1
    )
  }, [points])

  // Route each point to its owning group; optical is lifted into interfaces.
  const charts = useMemo(() => {
    const byGroup = new Map<string, Metric[]>()
    for (const point of points) {
      const group = opticalMetrics.has(point.metric)
        ? "interfaces"
        : (metricGroups.get(point.metric) ?? "other")
      if (!selectedGroups.includes(group)) continue
      byGroup.set(group, [...(byGroup.get(group) ?? []), point])
    }
    const out: ChartSpec[] = []
    const query = onuSearch.trim().toLowerCase()
    for (const [group, groupPoints] of byGroup) {
      if (group === "interfaces") {
        out.push(...buildInterfaceCharts(groupPoints, selectedInterfaces))
      } else if (group === "olt") {
        const filtered = query
          ? groupPoints.filter((point) =>
              String(point.labels?.onu_name ?? "")
                .toLowerCase()
                .includes(query)
            )
          : groupPoints
        out.push(...buildOltCharts(filtered))
      } else {
        const build = builders[group]
        if (build) out.push(...build(groupPoints))
      }
    }
    return out
  }, [points, selectedGroups, selectedInterfaces, metricGroups, onuSearch])

  const oltCards = useMemo(
    () => (selectedGroups.includes("olt") ? buildOltCards(points) : []),
    [points, selectedGroups]
  )
  const selectedDevice = devices.find((device) => device.id === targetId)

  const controls = (
    <div className="rounded-xl border bg-background p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <label
            className="grid max-w-xl flex-1 gap-2 text-sm font-medium"
            htmlFor="graph-device"
          >
            Device
            <select
              className="min-h-11 rounded-md border bg-background px-3.5 py-2 text-sm font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              id="graph-device"
              value={targetId}
              onChange={(event) => {
                setTargetId(event.target.value)
                setSelectedInterfaces([])
              }}
            >
              <option value="">Select device</option>
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Range</legend>
            <div className="flex min-h-11 rounded-md border p-1">
              {ranges.map((item) => (
                <button
                  className={`min-w-12 rounded px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${range === item.value ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}
                  key={item.label}
                  onClick={() => setRange(item.value)}
                  type="button"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
        <fieldset className="mt-5 border-t pt-4">
          <legend className="text-sm font-medium">Metrics to display</legend>
          <div className="mt-3 flex flex-wrap gap-2">
            {availableGroups.map(({ group, label }) => (
              <label
                className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors ${selectedGroups.includes(group) ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"}`}
                key={group}
              >
                <input
                  className="size-4 accent-primary"
                  type="checkbox"
                  checked={selectedGroups.includes(group)}
                  onChange={() =>
                    setSelectedGroups((current) =>
                      current.includes(group)
                        ? current.filter((item) => item !== group)
                        : [...current, group]
                    )
                  }
                />
                {label}
              </label>
            ))}
          </div>
          {selectedGroups.includes("olt") && (
            <div className="mt-4 border-t pt-4">
              <label
                className="grid gap-2 text-sm font-medium"
                htmlFor="onu-search"
              >
                Search ONU
                <input
                  className="min-h-11 rounded-md border bg-background px-3.5 py-2 text-sm font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  id="onu-search"
                  placeholder="Filter RX Power by ONU name"
                  type="search"
                  value={onuSearch}
                  onChange={(event) => setOnuSearch(event.target.value)}
                />
              </label>
            </div>
          )}
          {availableGroups.some(({ group }) => group === "interfaces") &&
            selectedGroups.includes("interfaces") && (
              <div className="mt-4 border-t pt-4">
                <p className="text-sm font-medium">Interfaces to display</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {interfaces.map(([id, label]) => (
                    <label
                      className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors ${selectedInterfaces.includes(id) ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"}`}
                      key={id}
                    >
                      <input
                        className="size-4 accent-primary"
                        type="checkbox"
                        checked={selectedInterfaces.includes(id)}
                        onChange={() =>
                          setSelectedInterfaces((current) =>
                            current.includes(id)
                              ? current.filter((item) => item !== id)
                              : [...current, id]
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
                {(statuses.length > 0 || speeds.length > 0) && (
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {interfaces
                      .filter(
                        ([id]) =>
                          statuses.some((item) => item.id === id) ||
                          speeds.some((item) => item.id === id)
                      )
                      .map(([id, label]) => {
                        const status = statuses.find((item) => item.id === id)
                        const speed = speeds.find((item) => item.id === id)
                        return (
                          <div
                            className="rounded-md border px-3 py-3 text-sm"
                            key={id}
                          >
                            <p className="font-medium">{label}</p>
                            <p className="mt-1 text-muted-foreground">
                              Speed: {speed ? formatSpeed(speed.speed) : "-"}
                            </p>
                            <p className="mt-1 text-muted-foreground">
                              Status:{" "}
                              <span
                                className={
                                  status?.up
                                    ? "font-semibold text-green-600"
                                    : "font-semibold text-red-600"
                                }
                              >
                                {status?.up ? "UP" : "DOWN"}
                              </span>
                            </p>
                          </div>
                        )
                      })}
                  </div>
                )}
              </div>
            )}
          {selectedGroups.includes("health") &&
            (hasReachable || healthStates.length > 0) && (
              <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-3">
                {healthStates.map(({ label, value }) => (
                  <div
                    className="rounded-md border px-3 py-3 text-sm"
                    key={label}
                  >
                    <p className="font-medium">{label}</p>
                    <p className="mt-1 font-semibold">
                      {value === 1 ? "ON" : "OFF"}
                    </p>
                  </div>
                ))}
                {hasReachable && (
                  <div className="rounded-md border px-3 py-3 text-sm">
                    <p className="font-medium">Reachable</p>
                    <p
                      className={`mt-1 font-semibold ${reachable ? "text-green-600" : "text-red-600"}`}
                    >
                      {reachable ? "UP" : "DOWN"}
                    </p>
                  </div>
                )}
              </div>
            )}
          {!availableGroups.length && (
            <p className="mt-3 text-sm text-muted-foreground">
              No metrics available for this device.
            </p>
          )}
        </fieldset>
      </div>
  )

  const before = (
    <>
      {error && (
        <div
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300"
          role="alert"
        >
          {error}
          {stale && " Showing stale data."}
        </div>
      )}
      {controls}
    </>
  )

  const chartsWidget = !charts.length ? (
    oltCards.length > 0 ? null : (
      <div className="grid gap-5 xl:grid-cols-2">
        <div className="flex min-h-[392px] items-center justify-center rounded-xl border bg-background px-5 text-center text-sm text-muted-foreground">
          {loading
            ? "Loading metric data…"
            : "Belum ada metric untuk device ini"}
        </div>
      </div>
    )
  ) : (
    <ChartGrid charts={charts} />
  )

  const oltWidget =
    oltCards.length > 0 ? (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {oltCards.map((card) => (
          <div
            className="rounded-xl border bg-background p-4 shadow-xs"
            key={card.label}
          >
            <p className="text-xs text-muted-foreground">{card.label}</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight">
              {card.value}
            </p>
          </div>
        ))}
      </div>
    ) : null

  const memoryWidget =
    selectedGroups.includes("memory") && capacities.length > 0 ? (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {capacities.map((volume) => {
          const total = volume.total ?? 0
          const used = volume.used ?? 0
          const free = Math.max(total - used, 0)
          const pct = total > 0 ? (used / total) * 100 : 0
          return (
            <div
              className="rounded-xl border bg-background p-4 shadow-xs"
              key={volume.name}
            >
              <p className="text-sm font-semibold">{volume.name}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {formatBytes(used)} of {formatBytes(total)} used
              </p>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${Math.min(pct, 100)}%` }}
                />
              </div>
              <div className="mt-2 flex justify-between text-xs text-muted-foreground">
                <span>{pct.toFixed(0)}% used</span>
                <span>{formatBytes(free)} free</span>
              </div>
            </div>
          )
        })}
      </div>
    ) : null

  return (
    <WidgetBoard
      before={before}
      description={
        selectedDevice
          ? `${selectedDevice.name} · ${availableGroups.length} metric groups`
          : "Pilih device untuk melihat metric."
      }
      labels={graphLabels}
      page="graph"
      renderWidget={(widget) => {
        switch (widget) {
          case "charts":
            return chartsWidget
          case "olt":
            return oltWidget
          case "memory":
            return memoryWidget
        }
      }}
      title="Metric graph"
      toolbar={
        <button
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border bg-background px-3.5 py-2 text-sm font-medium shadow-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
          onClick={() => void load()}
          disabled={loading}
          type="button"
        >
          <RefreshCw
            aria-hidden="true"
            className={`size-4 ${loading ? "animate-spin" : ""}`}
          />{" "}
          Refresh
        </button>
      }
      widgets={graphWidgetTypes}
    />
  )
}
