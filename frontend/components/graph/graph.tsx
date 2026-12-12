"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw, Clock3 } from "lucide-react"

import {
  fetchAvailableMetrics,
  fetchCorporates,
  fetchDevices,
  fetchMetrics,
  type Device,
  type Metric,
  type MetricGroup,
} from "@/lib/api"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { LoadingText } from "@/components/ui/spinner"
import { Checkbox } from "@/components/ui/checkbox"

import { Card, StatCard, statCardGrid, StatusPills } from "./card"
import {
  displayName,
  formatBytes,
  freshnessLabel,
  hiddenMetrics,
  isTotalBytes,
} from "./chart"
import { buildSystemCards, SystemCardGrid } from "./system_graph"
import { buildOltCards } from "./olt_graph"
import { buildSensors, SensorGrid, type Sensor } from "./sensors"
import { SensorDialog } from "./sensor-dialog"

// formatSpeed turns a bit/s value into a human Gbps/Mbps label.
function formatSpeed(bps: number): string {
  if (bps >= 1000000000) return `${(bps / 1000000000).toFixed(0)} Gbps`
  if (bps >= 1000000) return `${(bps / 1000000).toFixed(0)} Mbps`
  return `${bps} bps`
}

// Live window for the tile board. 30 minutes covers a 300 s poll at least
// twice, and a 60 s bucket keeps the payload near 30 points per series — just
// enough for makeChart to turn error counters into /s rates for the tiles.
const LIVE_WINDOW_MS = 30 * 60 * 1000
const POLL_MS = 30 * 1000

function metricNames(groups: MetricGroup[]): string[] {
  return groups.flatMap((group) =>
    group.metrics
      .map((metric) => metric.name)
      // icmp.up is hidden housekeeping everywhere else, but this page needs it:
      // it is the only series that still exists during an outage (SNMP is gated
      // behind a successful ping), and the only honest source for the outage
      // bands and the "Terjangkau" pill.
      .filter((metric) => metric === "icmp.up" || !hiddenMetrics.has(metric))
  )
}

export function Graph() {
  const [devices, setDevices] = useState<Device[]>([])
  const [targetId, setTargetId] = useState("")
  const [available, setAvailable] = useState<MetricGroup[]>([])
  // Group filter mirrors the availability page: "all", "none", or a corporate
  // id, resolved from /api/corporates + each device's corporate_id.
  const [group, setGroup] = useState("all")
  const [corporateNames, setCorporateNames] = useState<Record<string, string>>(
    {}
  )
  const [selectedInterfaces, setSelectedInterfaces] = useState<string[]>([])
  const [onuSearch, setOnuSearch] = useState("")
  const [points, setPoints] = useState<Metric[]>([])
  const [selectedSensor, setSelectedSensor] = useState<Sensor | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const requestId = useRef(0)
  const fetching = useRef(false)
  // Tracks whether the user has overridden the automatic interface selection.
  // Until then every interface is selected so charts show without filter clicks;
  // a refresh must not reset a choice.
  const interfacesTouched = useRef(false)
  const pointsRef = useRef<Metric[]>([])
  useEffect(() => {
    pointsRef.current = points
  }, [points])

  // Fetch inputs live in refs. Keeping them out of the callback deps means a
  // poll tick only re-fetches points instead of replaying targets/available,
  // and a device pick only re-fetches device metadata. targetId state stays for
  // the select UI.
  const targetIdRef = useRef("")
  const availableRef = useRef<MetricGroup[]>([])

  const load = useCallback(async (mode: "all" | "device" | "points") => {
    // A poll tick can land before the first metadata fetch has stored names;
    // an empty metric list means "every metric" to the API, so in that case
    // refresh the metadata instead of over-fetching.
    if (mode === "points" && !availableRef.current.length) mode = "all"
    const id = ++requestId.current
    // Background polls must not flash the spinner or disable the refresh
    // button; the skeleton only owns the first paint.
    if (!pointsRef.current.length) setLoading(true)
    const to = new Date()
    try {
      if (mode === "all") {
        const nextDevices = await fetchDevices()
        if (id !== requestId.current) return
        setDevices(nextDevices)
        // Group names load with the devices; a client role gets 403 on
        // /api/corporates, so the filter degrades to "Semua" (availability
        // page does the same fallback).
        void fetchCorporates()
          .then((corps) => {
            if (id !== requestId.current) return
            setCorporateNames(
              Object.fromEntries(corps.map((c) => [c.id, c.name] as const))
            )
          })
          .catch(() => {})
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
        setSelectedSensor(null)
      }
      let groups = availableRef.current
      if (mode !== "points") {
        if (!targetIdRef.current) {
          availableRef.current = []
          setAvailable([])
          setPoints([])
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
        return
      }
      const names = metricNames(groups)
      const result = await fetchMetrics({
        targetId: selected,
        metric: names,
        from: new Date(to.getTime() - LIVE_WINDOW_MS).toISOString(),
        to: to.toISOString(),
        limit: Math.min(20000, Math.max(1000, names.length * 2000)),
      })
      if (id !== requestId.current) return
      setPoints(result.points)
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
            : "Tidak dapat memuat data sensor."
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

  // PRTG-style live board: poll the same 30-minute window every 30 s. The
  // dialog does its own fetch, so polling pauses while it is open and the
  // in-flight guard keeps a slow response from stacking requests.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (fetching.current || selectedSensor) return
      fetching.current = true
      void load("points").finally(() => {
        fetching.current = false
      })
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load, selectedSensor])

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
    // The poller label carries the freshest name (ifDescr + ifAlias), so it
    // wins over the label stored at discovery time: a description added on the
    // router later must show up here without re-running discovery.
    const fresh = new Map<string, string>()
    for (const point of points) {
      if (metricGroups.get(point.metric) !== "interfaces") continue
      const pointLabels = point.labels ?? {}
      if (pointLabels.ifIndex === undefined) continue
      if (typeof pointLabels.name === "string" && pointLabels.name)
        fresh.set(String(pointLabels.ifIndex), pointLabels.name)
    }
    const configHasSelection =
      Array.isArray(device?.config?.interfaces) ||
      Object.keys(labels).length > 0
    for (const id of device?.config?.interfaces ?? []) {
      seen.set(id, fresh.get(id) || labels[id] || `Interface ${id}`)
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
  // The interfaces memo rebuilds on every poll; depend on the joined ids so the
  // default selection is only re-applied when the set itself changes.
  const interfaceIds = interfaces.map(([id]) => id).join(",")
  useEffect(() => {
    if (interfacesTouched.current) return
    setSelectedInterfaces(interfaceIds ? interfaceIds.split(",") : [])
  }, [interfaceIds])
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
    // Total and Used are two series of one volume; key the latest-per-series map
    // by both name and kind, or the newer series silently overwrites the other
    // and the card reads "0 GB used" or "0 GB total" depending on poll order.
    const latest = new Map<string, Metric>()
    for (const point of points) {
      if (!isTotalBytes(point.metric)) continue
      const labels = point.labels ?? {}
      if (labels.name === undefined) continue
      const kind = point.metric.endsWith("TotalBytes") ? "total" : "used"
      const key = `${String(labels.name)}|${kind}`
      const current = latest.get(key)
      if (!current || Date.parse(point.ts) > Date.parse(current.ts))
        latest.set(key, point)
    }
    const volumes = new Map<
      string,
      { name: string; total?: number; used?: number }
    >()
    for (const [key, point] of latest) {
      const [name] = key.split("|")
      const entry = volumes.get(name) ?? { name }
      if (point.metric.endsWith("TotalBytes")) entry.total = point.value
      else entry.used = point.value
      volumes.set(name, entry)
    }
    return [...volumes.values()].sort((a, b) =>
      (a.total ?? 0) < (b.total ?? 0) ? 1 : -1
    )
  }, [points])

  // Live tile board: one sensor per series, no history rendered on the page.
  const sensors = useMemo(
    () =>
      buildSensors(
        points,
        metricGroups,
        selectedInterfaces,
        onuSearch,
        available,
        interfaces
      ),
    [points, metricGroups, selectedInterfaces, onuSearch, available, interfaces]
  )
  const sensorGroups = useMemo(
    () => new Map(available.map((group) => [group.group, group.label])),
    [available]
  )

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
  // A sample older than two poll intervals is shown as stale, not as live
  // state. Two missed polls is the PRTG-like line between "late" and "old".
  const staleAfterMs = Math.max(
    (selectedDevice?.interval_seconds ?? 60) * 2 * 1000,
    2 * 60 * 1000
  )
  // All state pills are polled together, so they share one freshness line;
  // the oldest timestamp wins so a stale reading is never hidden by a fresh one.
  const stateTimestamps = [
    ...healthStates.map((state) => state.ts),
    ...(reachablePoint ? [reachablePoint.ts] : []),
  ]
  const stateFreshness = stateTimestamps.length
    ? freshnessLabel(
        new Date(
          Math.min(...stateTimestamps.map((ts) => Date.parse(ts)))
        ).toISOString(),
        staleAfterMs
      )
    : null

  // Group filter before the radio row, same shape as the availability picker:
  // a device with no corporate only appears under "Tanpa group".
  const groupOptions = Object.entries(corporateNames)
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const inGroup = (device: Device) => {
    if (group === "all") return true
    const g = device.corporate_id ?? null
    if (group === "none") return !g
    return g === group
  }
  const visibleDevices = devices.filter(inGroup)

  const controls = (
    <Card className="p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        {/* Group and device sit side by side as native selects: the picker
            scales to any fleet size in one row, and device status still shows
            — the option text spells it out, the pills below spell it live. */}
        <div className="min-w-0 flex-1 text-sm font-medium">
          <div className="mb-3 flex flex-wrap items-end gap-x-4 gap-y-3">
            <label className="grid gap-2" htmlFor="graph-group-picker">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Group
              </span>
              <select
                className="min-h-11 cursor-pointer border-2 border-border bg-card px-2.5 py-1.5 text-sm shadow-brutal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                id="graph-group-picker"
                onChange={(e) => setGroup(e.target.value)}
                value={group}
              >
                <option value="all">Semua group</option>
                <option value="none">Tanpa group</option>
                {groupOptions.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-2" htmlFor="graph-device-picker">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Device
              </span>
              <select
                aria-label="Pilih device"
                className="min-h-11 cursor-pointer border-2 border-border bg-card px-2.5 py-1.5 text-sm shadow-brutal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                id="graph-device-picker"
                onChange={(e) => {
                  targetIdRef.current = e.target.value
                  setTargetId(e.target.value)
                  interfacesTouched.current = false
                  setSelectedInterfaces([])
                  void load("device")
                }}
                value={targetId}
              >
                {visibleDevices.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.name}
                    {" — "}
                    {device.status === "up"
                      ? "Online"
                      : device.status === "down"
                        ? "Offline"
                        : "Tidak diketahui"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!visibleDevices.length && (
            <p className="mt-2 text-sm text-muted-foreground">
              Tidak ada device pada group ini.
            </p>
          )}
        </div>
      </div>
      <div className="mt-5">
        {availableGroups.some(({ group }) => group === "olt") && (
          <div className="mt-4 border-t-2 border-border pt-4">
            <label
              className="grid gap-2 text-sm font-medium"
              htmlFor="onu-search"
            >
              Cari ONU
              <input
                className="min-h-11 w-full border-2 border-border bg-card px-3.5 py-2 text-sm transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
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
          <div className="mt-4 border-t-2 border-border pt-4">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium">Interface ditampilkan</p>
                <span className="rounded-none border-2 border-border bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                  {selectedInterfaces.length}/{interfaces.length}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {interfaces.map(([id, label]) => {
                  const active = selectedInterfaces.includes(id)
                  const status = statuses.find((item) => item.id === id)
                  const speed = speeds.find((item) => item.id === id)
                  // UP/DOWN and link speed live on the chip itself; a second row
                  // of cards for the same interfaces only repeated them.
                  return (
                    <label
                      className={`inline-flex min-h-11 cursor-pointer items-center gap-2 border-2 border-border px-3.5 text-sm font-semibold transition-colors duration-100 select-none focus-within:ring-2 focus-within:ring-ring focus-within:outline-none ${active ? "bg-primary text-primary-foreground shadow-brutal-sm" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"}`}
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
                      {status ? (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-none border border-border px-1.5 py-0.5 text-[11px] font-semibold ${status.up ? "bg-success/15 text-success" : "bg-destructive/15 text-destructive"}`}
                        >
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-none bg-current"
                          />
                          {status.up ? "UP" : "DOWN"}
                        </span>
                      ) : null}
                      {speed ? (
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {formatSpeed(speed.speed)}
                        </span>
                      ) : null}
                    </label>
                  )
                })}
              </div>
            </div>
          )}
        {(hasReachable || healthStates.length > 0) && (
          <div className="mt-4 border-t-2 border-border pt-4">
            <p className="text-sm font-medium">Status</p>
            <StatusPills
              className="mt-3"
              pills={[
                ...healthStates.map(({ label, value, text }) => {
                  const ok = value === 1
                  return {
                    key: label,
                    label,
                    value: text || (ok ? "ON" : "OFF"),
                    status: ok ? ("success" as const) : ("destructive" as const),
                  }
                }),
                ...(hasReachable
                  ? [
                      {
                        key: "reachable",
                        label: "Terjangkau",
                        value: reachable ? "Online" : "Offline",
                        status: reachable
                          ? ("success" as const)
                          : ("destructive" as const),
                      },
                    ]
                  : []),
              ]}
            />
            {stateFreshness && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                <Clock3 aria-hidden="true" className="size-3.5" />
                {stateFreshness}
              </p>
            )}
          </div>
        )}
        {!availableGroups.length && !error && (
          <p className="mt-3 text-sm text-muted-foreground">
            Tidak ada sensor untuk device ini.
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

  // A device whose metrics are all already cards (ICMP latency, OLT scalars…)
  // has nothing left for the tile board; skip the empty placeholder rather than
  // claiming there is no data under a full set of cards.
  const hasCards =
    systemCards.length > 0 ||
    oltCards.length > 0 ||
    capacities.length > 0 ||
    statuses.length > 0 ||
    healthStates.length > 0 ||
    hasReachable
  const sensorsWidget = sensors.length ? (
    <SensorGrid
      labels={sensorGroups}
      onSelect={setSelectedSensor}
      sensors={sensors}
      staleAfterMs={staleAfterMs}
    />
  ) : hasCards ? null : (
    <Card className="flex min-h-[200px] items-center justify-center px-5 text-center text-sm text-muted-foreground">
      {loading ? (
        <LoadingText label="Memuat data sensor…" />
      ) : error ? null : (
        "Belum ada sensor untuk device ini"
      )}
    </Card>
  )

  const systemWidget =
    systemCards.length > 0 ? <SystemCardGrid cards={systemCards} /> : null

  const oltWidget =
    oltCards.length > 0 ? (
      <div className={statCardGrid}>
        {oltCards.map((card) => (
          <StatCard
            key={card.label}
            label={card.label}
            value={card.value}
          />
        ))}
      </div>
    ) : null

  const memoryWidget =
    capacities.length > 0 ? (
      <div className={statCardGrid}>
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
                <div className="h-2 w-full overflow-hidden border-2 border-border bg-muted">
                  <div
                    className={`h-full transition-[width] duration-500 ${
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
          <h1 className="font-heading text-4xl leading-none uppercase tracking-tight">
            Sensor
          </h1>
          <p className="mt-3 font-mono text-xs text-muted-foreground">
            {selectedDevice
              ? `${selectedDevice.name} · ${availableGroups.length} grup sensor`
              : "Pilih device untuk melihat sensor."}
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
      {sensorsWidget}
      {/* Remounted per sensor: the dialog seeds its range from the sensor's own
          freshness, so a picked tile must never inherit the previous one's. */}
      <SensorDialog
        key={selectedSensor?.key ?? "none"}
        onClose={() => setSelectedSensor(null)}
        sensor={selectedSensor}
        targetId={targetId}
      />
    </section>
  )
}
