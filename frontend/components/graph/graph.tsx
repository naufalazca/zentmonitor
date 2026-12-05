"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"

import {
  fetchAvailableMetrics,
  fetchDevices,
  fetchMetrics,
  type Device,
  type Metric,
  type MetricGroup,
  type SeriesStat,
} from "@/lib/api"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

import { Card, StatCard } from "./card"
import {
  ChartGrid,
  displayName,
  formatBytes,
  freshnessLabel,
  hiddenMetrics,
  isTotalBytes,
  opticalMetrics,
  type ChartSpec,
} from "./chart"
import { buildSystemCards, buildSystemCharts, SystemCardGrid } from "./system_graph"
import { buildCpuCharts } from "./cpu_graph"
import { buildInterfaceCharts } from "./interface_graph"
import { buildHealthCharts } from "./health_graph"
import { buildOltCards, buildOltCharts } from "./olt_graph"
import { buildOtherCharts } from "./other_graph"
import { MetricRangeControls } from "./metric-range-controls"

// formatSpeed turns a bit/s value into a human Gbps/Mbps label.
function formatSpeed(bps: number): string {
  if (bps >= 1000000000) return `${(bps / 1000000000).toFixed(0)} Gbps`
  if (bps >= 1000000) return `${(bps / 1000000).toFixed(0)} Mbps`
  return `${bps} bps`
}

const builders: Record<string, (points: Metric[]) => ChartSpec[]> = {
  system: buildSystemCharts,
  cpu: buildCpuCharts,
  health: buildHealthCharts,
  olt: buildOltCharts,
  other: buildOtherCharts,
}

// Chart sections read top-down: device scalars, CPU, then interfaces, and
// health last. Memory has no builder — it renders as capacity cards only.
const chartGroupOrder = ["system", "cpu", "interfaces", "health", "olt", "other"]

function metricNames(groups: MetricGroup[]): string[] {
  return groups.flatMap((group) =>
    group.metrics
      .map((metric) => metric.name)
      .filter((metric) => !hiddenMetrics.has(metric))
  )
}

export function Graph() {
  const [devices, setDevices] = useState<Device[]>([])
  const [targetId, setTargetId] = useState("")
  const [available, setAvailable] = useState<MetricGroup[]>([])
  const [selectedInterfaces, setSelectedInterfaces] = useState<string[]>([])
  const [onuSearch, setOnuSearch] = useState("")
  const [points, setPoints] = useState<Metric[]>([])
  const [stats, setStats] = useState<SeriesStat[]>([])
  const [range, setRange] = useState(60 * 60 * 1000)
  const [effectiveBucketSeconds, setEffectiveBucketSeconds] = useState<
    number | undefined
  >(undefined)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const requestId = useRef(0)
  // Tracks whether the user has overridden the automatic interface selection.
  // Until then every interface is selected so charts show without filter clicks;
  // a refresh must not reset a choice.
  const interfacesTouched = useRef(false)
  const pointsRef = useRef<Metric[]>([])
  useEffect(() => {
    pointsRef.current = points
  }, [points])

  // Fetch inputs live in refs. Keeping them out of the callback deps means a
  // range click only re-fetches points instead of replaying targets/available,
  // and a device pick only re-fetches device metadata. targetId state stays for
  // the select UI.
  const targetIdRef = useRef("")
  const availableRef = useRef<MetricGroup[]>([])
  const rangeRef = useRef(range)

  const load = useCallback(async (mode: "all" | "device" | "points") => {
    // A range click can land before the first metadata fetch has stored names;
    // an empty metric list means "every metric" to the API, so in that case
    // refresh the metadata instead of over-fetching.
    if (mode === "points" && !availableRef.current.length) mode = "all"
    const id = ++requestId.current
    setLoading(true)
    const to = new Date()
    try {
      if (mode === "all") {
        const nextDevices = await fetchDevices()
        if (id !== requestId.current) return
        setDevices(nextDevices)
        if (!targetIdRef.current) {
          const first = nextDevices[0]?.id ?? ""
          targetIdRef.current = first
          setTargetId(first)
        }
      }
      // A failed device switch must not leave the last device's points on
      // screen labelled as this one's; clear before fetching the new device.
      if (mode === "device") {
        pointsRef.current = []
        setPoints([])
        setStats([])
      }
      let groups = availableRef.current
      if (mode !== "points") {
        if (!targetIdRef.current) {
          availableRef.current = []
          setAvailable([])
          setPoints([])
          setStats([])
          return
        }
        groups = await fetchAvailableMetrics(targetIdRef.current)
        if (id !== requestId.current) return
        availableRef.current = groups
        setAvailable(groups)
      }
      const selected = targetIdRef.current
      if (!selected) {
        setPoints([])
        setStats([])
        return
      }
      const names = metricNames(groups)
      const result = await fetchMetrics({
        targetId: selected,
        metric: names,
        from: new Date(to.getTime() - rangeRef.current).toISOString(),
        to: to.toISOString(),
        limit: Math.min(20000, Math.max(1000, names.length * 2000)),
      })
      if (id !== requestId.current) return
      setPoints(result.points)
      setStats(result.stats)
      setEffectiveBucketSeconds(result.bucketSeconds)
      setError(null)
      setStale(false)
    } catch (reason) {
      if (id !== requestId.current) return
      // fetch() rejects with TypeError on network failure; the browser's
      // message is English and technical, so speak the user's language.
      setError(
        reason instanceof TypeError
          ? "Tidak dapat terhubung ke server. Periksa koneksi Anda."
          : reason instanceof Error
            ? reason.message
            : "Tidak dapat memuat data metrik."
      )
      setStale(pointsRef.current.length > 0)
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void load("all"), 0)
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
  useEffect(() => {
    if (interfacesTouched.current) return
    setSelectedInterfaces(interfaces.map(([id]) => id))
  }, [interfaces])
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
        ts: point.ts,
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
  const reachablePoint = useMemo(() => {
    const latest = points
      .filter((point) => point.metric === "icmp.up")
      .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0]
    return latest ?? null
  }, [points])
  const reachable = reachablePoint?.value === 1
  const hasReachable = reachablePoint !== null
  const healthStates = useMemo(() => {
    // Any on/off state metric (PSU, fan, power supply…) becomes a status card
    // rather than a flat graph line.
    const latest = new Map<string, Metric>()
    for (const point of points) {
      if (metricGroups.get(point.metric) !== "health") continue
      // Fan is speed, not an on/off state — it charts with the other fans.
      if (/fan/i.test(point.metric)) continue
      if (!/state/i.test(point.metric)) continue
      const current = latest.get(point.metric)
      if (!current || Date.parse(point.ts) > Date.parse(current.ts))
        latest.set(point.metric, point)
    }
    return [...latest.values()].map((point) => ({
      label: point.display || displayName(point),
      value: point.value,
      text: point.display_value,
      ts: point.ts,
    }))
  }, [points, metricGroups])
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
      // Byte volumes render as capacity cards, never as trend lines.
      if (isTotalBytes(point.metric)) continue
      const group = opticalMetrics.has(point.metric)
        ? "interfaces"
        : (metricGroups.get(point.metric) ?? "other")
      if (group === "memory") continue
      const bucket = byGroup.get(group)
      if (bucket) bucket.push(point)
      else byGroup.set(group, [point])
    }
    const out: ChartSpec[] = []
    const query = onuSearch.trim().toLowerCase()
    for (const group of chartGroupOrder) {
      const groupPoints = byGroup.get(group)
      if (!groupPoints) continue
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
  }, [points, selectedInterfaces, metricGroups, onuSearch])

  const oltCards = useMemo(() => buildOltCards(points), [points])
  const systemCards = useMemo(
    () =>
      buildSystemCards(
        points.filter(
          (point) => (metricGroups.get(point.metric) ?? "other") === "system"
        )
      ),
    [points, metricGroups]
  )
  const selectedDevice = devices.find((device) => device.id === targetId)
  // A status computed from a sample older than the chosen range (floor 10 min)
  // is shown as stale, not as live state.
  const staleAfterMs = Math.max(range, 10 * 60 * 1000)

  const controls = (
    <Card className="p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="grid max-w-xl flex-1 gap-2 text-sm font-medium">
          <span id="graph-device-label">Device</span>
          <Select
            value={targetId}
            onValueChange={(value) => {
              const next = value ?? ""
              targetIdRef.current = next
              setTargetId(next)
              interfacesTouched.current = false
              setSelectedInterfaces([])
              void load("device")
            }}
          >
            <SelectTrigger
              className="min-h-11 w-full"
              aria-labelledby="graph-device-label"
            >
              <SelectValue>
                {devices.find((device) => device.id === targetId)?.name ??
                  "Pilih device"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {devices.map((device) => (
                <SelectItem key={device.id} value={device.id}>
                  {device.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <MetricRangeControls
          intervalSeconds={effectiveBucketSeconds}
          onRangeChange={(ms) => {
            rangeRef.current = ms
            setRange(ms)
            void load("points")
          }}
          rangeMs={range}
        />
      </div>
      <div className="mt-5">
        {availableGroups.some(({ group }) => group === "olt") && (
          <div className="mt-4 border-t pt-4">
            <label
              className="grid gap-2 text-sm font-medium"
              htmlFor="onu-search"
            >
              Cari ONU
              <input
                className="min-h-11 rounded-lg border border-transparent bg-input/50 px-3.5 py-2 text-sm font-normal transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
                id="onu-search"
                placeholder="Filter RX Power berdasarkan nama ONU"
                type="search"
                value={onuSearch}
                onChange={(event) => setOnuSearch(event.target.value)}
              />
            </label>
          </div>
        )}
        {availableGroups.some(({ group }) => group === "interfaces") && (
          <div className="mt-4 border-t pt-4">
              <p className="text-sm font-medium">Interface ditampilkan</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {interfaces.map(([id, label]) => {
                  const active = selectedInterfaces.includes(id)
                  return (
                    <label
                      className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm transition-colors select-none focus-within:ring-2 focus-within:ring-ring focus-within:outline-none ${active ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"}`}
                      key={id}
                    >
                      <Checkbox
                        checked={active}
                        onCheckedChange={() => {
                          interfacesTouched.current = true
                          setSelectedInterfaces((current) =>
                            current.includes(id)
                              ? current.filter((item) => item !== id)
                              : [...current, id]
                          )
                        }}
                      />
                      {label}
                    </label>
                  )
                })}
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
                        <StatCard
                          badge={status ? (status.up ? "UP" : "DOWN") : "—"}
                          status={
                            status ? (status.up ? "success" : "destructive") : undefined
                          }
                          hint={
                            status ? (
                              <span className="flex items-center gap-1.5">
                                {speed
                                  ? `${formatSpeed(speed.speed)}`
                                  : "Speed —"}
                                <span aria-hidden="true">·</span>
                                {freshnessLabel(status.ts, staleAfterMs)}
                              </span>
                            ) : undefined
                          }
                          key={id}
                          label={label}
                          value={speed ? formatSpeed(speed.speed) : "—"}
                        />
                      )
                    })}
                </div>
              )}
            </div>
          )}
        {(hasReachable || healthStates.length > 0) && (
          <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-3">
            {healthStates.map(({ label, value, text, ts }) => {
              const ok = value === 1
              // The value already spells the state; a badge beside it would
              // say it twice.
              return (
                <StatCard
                  badge={text ? undefined : ok ? "OK" : "Fail"}
                  hint={freshnessLabel(ts, staleAfterMs)}
                  key={label}
                  label={label}
                  status={ok ? "success" : "destructive"}
                  value={text || (ok ? "ON" : "OFF")}
                />
              )
            })}
            {hasReachable && (
              <StatCard
                badge={reachable ? "UP" : "DOWN"}
                hint={freshnessLabel(reachablePoint?.ts, staleAfterMs)}
                label="Terjangkau"
                status={reachable ? "success" : "destructive"}
                value={reachable ? "Online" : "Offline"}
              />
            )}
          </div>
        )}
        {!availableGroups.length && !error && (
          <p className="mt-3 text-sm text-muted-foreground">
            Tidak ada metrik untuk device ini.
          </p>
        )}
      </div>
    </Card>
  )

  const before = (
    <>
      {error && (
        <Alert variant="destructive">
          {error}
          {stale && " Menampilkan data lama."}
        </Alert>
      )}
      {controls}
    </>
  )

  const chartsWidget = !charts.length ? (
    oltCards.length > 0 || systemCards.length > 0 ? null : error ? null : (
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="flex min-h-[260px] items-center justify-center px-5 text-center text-sm text-muted-foreground sm:min-h-[392px]">
          {loading
            ? "Memuat data metrik…"
            : "Belum ada metrik untuk device ini"}
        </Card>
      </div>
    )
  ) : (
    <ChartGrid charts={charts} stats={stats} />
  )

  const systemWidget =
    systemCards.length > 0 ? <SystemCardGrid cards={systemCards} /> : null

  const oltWidget =
    oltCards.length > 0 ? (
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {oltCards.map((card) => (
          <StatCard key={card.label} label={card.label} value={card.value} />
        ))}
      </div>
    ) : null

  const memoryWidget =
    capacities.length > 0 ? (
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {capacities.map((volume) => {
          const total = volume.total ?? 0
          const used = volume.used ?? 0
          const free = Math.max(total - used, 0)
          const pct = total > 0 ? (used / total) * 100 : 0
          return (
            <StatCard
              badge={`${pct.toFixed(0)}%`}
              hint={`${formatBytes(used)} dari ${formatBytes(total)} terpakai`}
              key={volume.name}
              label={volume.name}
              status={
                pct >= 90 ? "destructive" : pct >= 75 ? "warning" : undefined
              }
              value={formatBytes(free)}
              valueClassName={pct >= 75 ? undefined : "text-success"}
            >
              <div className="mt-3">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-[width] duration-500 ${
                      pct >= 90
                        ? "bg-destructive"
                        : pct >= 75
                          ? "bg-warning"
                          : "bg-primary"
                    }`}
                    style={{ width: `${Math.min(pct, 100)}%` }}
                  />
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                  {pct.toFixed(0)}% terpakai · {formatBytes(total)} total
                </p>
              </div>
            </StatCard>
          )
        })}
      </div>
    ) : null

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Metrik
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {selectedDevice
              ? `${selectedDevice.name} · ${availableGroups.length} grup metrik`
              : "Pilih device untuk melihat metrik."}
          </p>
        </div>
        <Button
          variant="outline"
          className="min-h-11"
          onClick={() => void load("all")}
          disabled={loading}
        >
          <RefreshCw
            aria-hidden="true"
            className={loading ? "animate-spin" : ""}
          />
          Muat ulang
        </Button>
      </div>
      {before}
      {systemWidget}
      {memoryWidget}
      {oltWidget}
      {chartsWidget}
    </section>
  )
}
