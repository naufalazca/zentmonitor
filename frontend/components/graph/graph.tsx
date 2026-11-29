"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import {
  fetchAvailableMetrics,
  fetchDevices,
  fetchMetrics,
  type Device,
  type Metric,
  type MetricGroup,
} from "@/lib/api"

const ranges = [
  { label: "1h", value: 60 * 60 * 1000 },
  { label: "6h", value: 6 * 60 * 60 * 1000 },
  { label: "24h", value: 24 * 60 * 60 * 1000 },
] as const

const hiddenMetrics = new Set([
  "icmp.sent",
  "icmp.recv",
  "icmp.up",
  "sysUpTime",
  "mtxrHlProcessorFrequency",
])

const colors = [
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#ca8a04",
  "#dc2626",
  "#16a34a",
  "#ea580c",
]

function seriesName(metric: Metric) {
  const labels = metric.labels ?? {}
  const name =
    typeof labels.name === "string"
      ? labels.name
      : labels.ifIndex !== undefined
        ? `Interface ${String(labels.ifIndex)}`
        : ""
  return name
    ? `${metric.display || metric.metric} · ${name}`
    : metric.display || metric.metric
}

function isCounter(metric: string) {
  // ifInOctets/ifOutOctets are converted to bps by the poller before storage,
  // so they must not be diffed again here. Errors are still raw counters.
  return ["ifInErrors", "ifOutErrors"].includes(metric)
}

function isTotalBytes(metric: string) {
  return /(?:Total|Used)Bytes$/.test(metric)
}

function ratePoints(metrics: Metric[]) {
  const bySeries = new Map<string, Metric[]>()
  for (const point of metrics) {
    const id = String(point.labels?.ifIndex ?? "")
    bySeries.set(`${point.metric}|${id}`, [
      ...(bySeries.get(`${point.metric}|${id}`) ?? []),
      point,
    ])
  }
  return [...bySeries.values()].flatMap((series) => {
    const sorted = [...series].sort(
      (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
    )
    if (!sorted.length || !isCounter(sorted[0].metric)) return sorted
    return sorted.map((point, index) => {
      if (index === 0) return { ...point, value: 0 }
      const seconds =
        (Date.parse(point.ts) - Date.parse(sorted[index - 1].ts)) / 1000
      const delta =
        point.value >= sorted[index - 1].value
          ? point.value - sorted[index - 1].value
          : point.value
      return { ...point, value: seconds > 0 ? delta / seconds : 0 }
    })
  })
}

function makeChart(metrics: Metric[]) {
  const keys = new Map<string, { key: string; label: string }>()
  const data = new Map<number, Record<string, number>>()
  for (const point of ratePoints(metrics).sort(
    (a, b) => Date.parse(a.ts) - Date.parse(b.ts)
  )) {
    const labels = point.labels ?? {}
    const identity =
      labels.ifIndex !== undefined
        ? String(labels.ifIndex)
        : JSON.stringify(labels)
    const key = `${point.metric}|${identity}`
    const series = keys.get(key) ?? {
      key: `series_${keys.size}`,
      label: seriesName(point),
    }
    keys.set(key, series)
    const timestamp = Date.parse(point.ts)
    data.set(timestamp, {
      ...(data.get(timestamp) ?? {}),
      timestamp,
      [series.key]: point.value,
    })
  }
  return { data: [...data.values()], series: [...keys.values()] }
}

function formatTime(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(value)
}

function formatValue(value: number) {
  const units = ["", "k", "M", "G", "T"]
  let scaled = Math.abs(value)
  let unit = 0
  while (scaled >= 1000 && unit < units.length - 1) {
    scaled /= 1000
    unit++
  }
  return `${value < 0 ? "-" : ""}${scaled.toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2).replace(/\\.?0+$/, "")} ${units[unit]}`.trim()
}

function formatBytes(value: number) {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let scaled = Math.abs(value)
  let unit = 0
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024
    unit++
  }
  const text = scaled.toFixed(scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2)
  return `${value < 0 ? "-" : ""}${text} ${units[unit]}`
}

function formatChartValue(groupName: string, value: number) {
  if (/traffic/i.test(groupName)) return `${formatValue(value)}bps`
  if (/bytes/i.test(groupName)) return `${formatValue(value * 8)}bps`
  if (!/latency|jitter/i.test(groupName)) return formatValue(value)
  const milliseconds = value > 1000 ? value / 1e6 : value
  const decimals = milliseconds < 1 ? 3 : 2
  return `${milliseconds.toFixed(decimals)} ms`
}

export function Graph() {
  const [devices, setDevices] = useState<Device[]>([])
  const [targetId, setTargetId] = useState("")
  const [available, setAvailable] = useState<MetricGroup[]>([])
  const [selectedGroups, setSelectedGroups] = useState<string[]>([])
  const [selectedInterfaces, setSelectedInterfaces] = useState<string[]>([])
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
  const speeds = useMemo(() => {
    const latest = new Map<string, Metric>()
    for (const point of points) {
      if (point.metric !== "ifSpeed") continue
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
        speed: point.value,
      }))
  }, [points, selectedInterfaces, interfaces])
  const groups = useMemo(() => {
    const grouped = new Map<string, Metric[]>()
    for (const point of points) {
      if (
        hiddenMetrics.has(point.metric) ||
        isTotalBytes(point.metric) ||
        ["mtxrHlPowerSupplyState", "mtxrHlBackupPowerSupplyState"].includes(
          point.metric
        )
      )
        continue
      const group = metricGroups.get(point.metric) ?? "other"
      if (!selectedGroups.includes(group)) continue
      if (group === "interfaces") {
        const ifIndex = point.labels?.ifIndex
        if (
          ifIndex === undefined ||
          !selectedInterfaces.includes(String(ifIndex))
        )
          continue
      }
      if (
        group === "interfaces" &&
        ["ifSpeed", "ifOperStatus"].includes(point.metric)
      )
        continue
      if (
        [
          "icmp.rtt_avg_ms",
          "icmp.rtt_min_ms",
          "icmp.rtt_max_ms",
          "icmp.rtt_stddev_ms",
        ].includes(point.metric)
      ) {
        grouped.set("latency", [...(grouped.get("latency") ?? []), point])
      } else if (point.metric === "icmp.jitter_ms") {
        grouped.set("jitter", [...(grouped.get("jitter") ?? []), point])
      } else if (point.metric === "icmp.loss_pct") {
        grouped.set("packetLoss", [...(grouped.get("packetLoss") ?? []), point])
      } else if (
        ["mtxrHlFanSpeed1", "mtxrHlFanSpeed2"].includes(point.metric)
      ) {
        grouped.set("fans", [...(grouped.get("fans") ?? []), point])
      } else if (point.metric === "mtxrHlProcessorTemperature") {
        grouped.set("cpuTemperature", [
          ...(grouped.get("cpuTemperature") ?? []),
          point,
        ])
      } else {
        const key =
          group === "interfaces" &&
          ["ifInErrors", "ifOutErrors"].includes(point.metric)
            ? "errorRates"
            : group === "interfaces" &&
                ["ifInOctets", "ifOutOctets"].includes(point.metric)
              ? "traffic"
              : group === "interfaces"
                ? point.metric
                : group === "memory"
                  ? point.display || point.metric
                  : group
        grouped.set(key, [...(grouped.get(key) ?? []), point])
      }
    }
    return [...grouped.entries()].map(([name, values]) => ({
      name:
        name === "errorRates"
          ? "Error Rates"
          : name === "traffic"
            ? "Traffic"
            : name === "latency"
              ? "Latency"
              : name === "jitter"
                ? "Jitter"
                : name === "packetLoss"
                  ? "Packet Loss"
                  : name === "fans"
                    ? "Fans"
                    : name === "cpuTemperature"
                      ? "CPU Temperature"
                      : name === "interfaces"
                        ? "Interfaces"
                        : name === "other"
                          ? "Other"
                          : values[0]?.display ||
                            availableGroups.find(
                              (group) => group.group === name
                            )?.label ||
                            name,
      chart: makeChart(values),
    }))
  }, [
    points,
    selectedGroups,
    selectedInterfaces,
    metricGroups,
    availableGroups,
  ])
  const selectedDevice = devices.find((device) => device.id === targetId)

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

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Metric graph
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {selectedDevice?.name || "Select a device"} ·{" "}
            {availableGroups.length} metric groups
          </p>
        </div>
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
      </div>
      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
          {stale && " Showing stale data."}
        </div>
      )}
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
              </div>
            )}
          {selectedGroups.includes("health") &&
            (statuses.length > 0 ||
              speeds.length > 0 ||
              hasReachable ||
              healthStates.length > 0) && (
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
                          Speed:{" "}
                          {speed
                            ? `${(speed.speed / 1000000000).toFixed(0)} Gbps`
                            : "-"}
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
          {!availableGroups.length && (
            <p className="mt-3 text-sm text-muted-foreground">
              No metrics available for this device.
            </p>
          )}
        </fieldset>
      </div>
      {selectedGroups.includes("memory") && capacities.length > 0 && (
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
      )}
      {!groups.length ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <div className="flex min-h-[392px] items-center justify-center rounded-xl border bg-background px-5 text-center text-sm text-muted-foreground">
            {loading ? "Loading metric data…" : "Belum ada metric untuk device ini"}
          </div>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {groups.map(({ name, chart }) => (
            <article
              className="min-w-0 overflow-hidden rounded-xl border bg-background shadow-xs"
              key={name}
            >
              <div className="border-b px-5 py-4">
                <h2 className="font-semibold">{name}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {chart.series.length} series
                </p>
              </div>
              <div className="h-[320px] w-full p-4">
                <ResponsiveContainer height="100%" width="100%">
                  <LineChart
                    data={chart.data}
                    margin={{ top: 8, right: 12, left: 4, bottom: 8 }}
                  >
                    <CartesianGrid
                      stroke="var(--border)"
                      strokeDasharray="3 3"
                    />
                    <XAxis
                      dataKey="timestamp"
                      domain={["dataMin", "dataMax"]}
                      tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                      tickFormatter={formatTime}
                      tickLine={{ stroke: "var(--muted-foreground)" }}
                      type="number"
                    />
                    <YAxis
                      tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                      tickFormatter={(value) =>
                        formatChartValue(name, Number(value))
                      }
                      tickLine={{ stroke: "var(--muted-foreground)" }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--popover)",
                        border: "1px solid var(--border)",
                        borderRadius: "8px",
                        color: "var(--popover-foreground)",
                        boxShadow: "0 4px 12px rgb(0 0 0 / 15%)",
                      }}
                      cursor={{
                        stroke: "var(--muted-foreground)",
                        strokeDasharray: "4 4",
                      }}
                      formatter={(value, series) => [
                        formatChartValue(name, Number(value)),
                        String(series),
                      ]}
                      itemStyle={{ color: "var(--popover-foreground)" }}
                      labelFormatter={(value) => formatTime(Number(value))}
                      labelStyle={{
                        color: "var(--muted-foreground)",
                        fontWeight: 600,
                      }}
                    />
                    <Legend />
                    {chart.series.map((series, index) => (
                      <Line
                        dataKey={series.key}
                        dot={false}
                        key={series.key}
                        name={series.label}
                        stroke={
                          name === "Traffic"
                            ? series.label.startsWith("RX")
                              ? "#16a34a"
                              : "#f97316"
                            : colors[index % colors.length]
                        }
                        strokeWidth={2}
                        type="monotone"
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
