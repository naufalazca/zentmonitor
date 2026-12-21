"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Activity, RefreshCw, Search, Server } from "lucide-react"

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

import { Card } from "./card"
import { hiddenMetrics } from "./chart-types"
import { buildSensors } from "./sensor-utils"
import { SensorGrid } from "./sensor-grid"
import { type Sensor } from "./sensor-types"
import { createMetricResolver, type MetricResolver } from "./views/resolver"

import { PanelBar } from "@/components/layout/panel"

import { Checkbox } from "@/components/ui/checkbox"

import { SensorDialog } from "./sensor-dialog"

// formatSpeed turns a bit/s value into a human Gbps/Mbps label.
function formatSpeed(bps: number): string {
  if (bps >= 1000000000) return `${(bps / 1000000000).toFixed(0)} Gbps`
  if (bps >= 1000000) return `${(bps / 1000000).toFixed(0)} Mbps`
  return `${bps} bps`
}

// Live window for the tile board. Targets poll every 5 minutes and graphs are
// bucketed at 5 minutes, so a 30-minute window gives six points per series —
// enough for makeChart to turn error counters into /s rates for the tiles.
const LIVE_WINDOW_MS = 30 * 60 * 1000
const POLL_MS = 5 * 60 * 1000

// Housekeeping metrics are dropped everywhere; a template can still mark a
// hidden metric `fetch` (icmp.up for outage bands, sysUpTime for the
// Availability row) to keep it in the request.
function metricNames(groups: MetricGroup[], resolver: MetricResolver): string[] {
  return groups.flatMap((group) =>
    group.metrics
      .map((metric) => metric.name)
      .filter((metric) => {
        if (!hiddenMetrics.has(metric)) return true
        return resolver.resolve(metric, group.group, metric).fetch === true
      })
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
  // Devices are read inside the fetch callback, which must not re-run when the
  // poll updates them; a ref keeps the latest list without becoming a dep.
  const devicesRef = useRef<Device[]>([])
  useEffect(() => {
    devicesRef.current = devices
  }, [devices])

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
        // The fetch below reads devicesRef in the same tick; the state effect
        // only runs after render, so update the ref now too.
        devicesRef.current = nextDevices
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
      // The device's vendor/override template decides which hidden metrics
      // still need fetching, so resolve fresh here rather than from state.
      const device = devicesRef.current.find(
        (item) => item.id === targetIdRef.current
      )
      const names = metricNames(
        groups,
        createMetricResolver({
          vendor: device?.config?.vendor,
          override: device?.config?.sensor_template,
        })
      )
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
      const group = metricGroups.get(point.metric)
      if (group !== "interfaces" && group !== "interface-health") continue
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
        const group = metricGroups.get(point.metric)
        if (group !== "interfaces" && group !== "interface-health") continue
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
  // All readings, including capacity and health, use the same sensor table.
  // The table owns filtering; this memo only reshapes the polled points.
  // Live tile board: one sensor per series, no history rendered on the page.
  const selectedDevice = devices.find((device) => device.id === targetId)
  // Device-scoped presentation template: vendor defaults plus this device's
  // config overrides. Changing one device's template never touches another.
  const resolver = useMemo(
    () =>
      createMetricResolver({
        vendor: selectedDevice?.config?.vendor,
        override: selectedDevice?.config?.sensor_template,
      }),
    [selectedDevice?.config?.vendor, selectedDevice?.config?.sensor_template]
  )
  const statuses = useMemo(() => {
    // Up/down is the link view flagged as a state (ifOperStatus today).
    const latest = new Map<string, Metric>()
    for (const point of points) {
      const view = resolver.resolve(point.metric, metricGroups.get(point.metric))
      if (view.kind !== "link" || !view.stateTrue) continue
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
  }, [points, selectedInterfaces, interfaces, resolver, metricGroups])
  const speeds = useMemo(() => {
    // Link speed is the link view carrying a bps unit. `preferred` (ifHighSpeed,
    // already bps) wins over the 32-bit ifSpeed that saturates near 4.29 Gbps.
    const latest = new Map<string, { point: Metric; high: boolean }>()
    for (const point of points) {
      const view = resolver.resolve(point.metric, metricGroups.get(point.metric))
      if (view.kind !== "link" || view.unit !== "bps") continue
      const id = String(point.labels?.ifIndex ?? "")
      if (!id || !selectedInterfaces.includes(id)) continue
      const high = Boolean(view.preferred)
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
  }, [points, selectedInterfaces, interfaces, resolver, metricGroups])
  const sensors = useMemo(
    () =>
      buildSensors(
        points,
        metricGroups,
        selectedInterfaces,
        onuSearch,
        available,
        interfaces,
        resolver
      ),
    [
      points,
      metricGroups,
      selectedInterfaces,
      onuSearch,
      available,
      interfaces,
      resolver,
    ]
  )
  // A sample older than two poll intervals is shown as stale, not as live
  // state. Two missed polls is the PRTG-like line between "late" and "old".
  const staleAfterMs = Math.max(
    (selectedDevice?.interval_seconds ?? 300) * 2 * 1000,
    2 * 60 * 1000
  )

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

  // Fleet-level counters for the live bar: what an operator checks first when
  // the page loads, before reading any single row.
  const openInterfaces = statuses.filter((status) => status.up).length
  const downInterfaces = statuses.length - openInterfaces

  const pickerClass =
    "h-9 cursor-pointer border-2 border-border bg-card px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
  const labelClass =
    "font-mono text-[10px] font-bold tracking-[0.14em] uppercase text-muted-foreground"

  const controls = (
    <Card className="rounded-none border shadow-none">
      {/* Filter deck: one toolbar row. Group and device are native selects so
          the picker scales to any fleet size without a custom combobox; the
          ONU search only appears for OLT devices, and the counters on the right
          stay put so the bar never reflows between devices. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b-2 border-border px-3 py-2.5">
        <span className="flex items-center gap-2">
          <label className={labelClass} htmlFor="graph-group-picker">
            Group
          </label>
          <select
            className={pickerClass}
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
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <label className={labelClass} htmlFor="graph-device-picker">
            Device
          </label>
          <select
            aria-label="Pilih device"
            className={`${pickerClass} max-w-full min-w-0 flex-1 sm:max-w-72`}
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
        </span>
        {availableGroups.some(({ group }) => group === "olt") && (
          <span className="relative flex min-w-0 items-center">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            />
            <input
              aria-label="Cari ONU"
              className="h-9 w-full min-w-44 border-2 border-border bg-card pr-2 pl-8 text-sm transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
              id="onu-search"
              placeholder="Cari ONU"
              type="search"
              value={onuSearch}
              onChange={(event) => setOnuSearch(event.target.value)}
            />
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground tabular-nums">
          {statuses.length ? (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 bg-success" />
              {openInterfaces} UP
            </span>
          ) : null}
          {downInterfaces ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-destructive">
              <span aria-hidden="true" className="size-2 bg-destructive" />
              {downInterfaces} DOWN
            </span>
          ) : null}
          {sensors.filter((sensor) => sensor.status === "down").length ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-destructive">
              <Activity aria-hidden="true" className="size-3" />
              {sensors.filter((sensor) => sensor.status === "down").length}{" "}
              alarm
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5 border-l-2 border-border pl-3">
            <Server aria-hidden="true" className="size-3" />
            {sensors.length} sensor
          </span>
        </div>
      </div>

      {!visibleDevices.length && (
        <p className="border-b-2 border-border px-3 py-2 text-sm text-muted-foreground">
          Tidak ada device pada group ini.
        </p>
      )}

      {availableGroups.some(
        ({ group }) => group === "interfaces" || group === "interface-health"
      ) && (
        <details className="border-b border-border/40 px-3 py-2">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">
            <span>Pilih interface</span>
            <span className="border border-border/50 bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
              {selectedInterfaces.length}/{interfaces.length}
            </span>
          </summary>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {interfaces.map(([id, label]) => {
              const active = selectedInterfaces.includes(id)
              const status = statuses.find((item) => item.id === id)
              const speed = speeds.find((item) => item.id === id)
              // UP/DOWN and link speed live on the chip itself; a second row
              // of cards for the same interfaces only repeated them.
              return (
                <label
                  className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 border-2 border-border px-2 text-xs font-semibold transition-colors duration-100 select-none focus-within:ring-2 focus-within:ring-ring focus-within:outline-none ${active ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"}`}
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
                      className={`inline-flex items-center gap-1 px-1 py-0.5 font-mono text-[10px] font-bold ${status.up ? "text-success" : "text-destructive"}`}
                    >
                      <span
                        aria-hidden="true"
                        className="size-1.5 bg-current"
                      />
                      {status.up ? "UP" : "DOWN"}
                    </span>
                  ) : null}
                  {speed ? (
                    <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                      {formatSpeed(speed.speed)}
                    </span>
                  ) : null}
                </label>
              )
            })}
          </div>
        </details>
      )}

      {!availableGroups.length && !error && (
        <p className="px-3 py-2.5 text-sm text-muted-foreground">
          Tidak ada sensor untuk device ini.
        </p>
      )}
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

  // Every metric is a row now; the table replaces the old card-only widgets.
  const readout = sensors.length
    ? `${sensors.length} sensor · ${
        sensors.filter((sensor) => sensor.ts).length
      } live`
    : null

  const sensorsWidget = sensors.length ? (
    <section className="border border-border bg-card">
      <PanelBar
        actions={
          <span className="border border-background/30 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums">
            {readout}
          </span>
        }
        icon={<Activity aria-hidden="true" className="size-4" />}
        index="02"
        meta="Pilih sensor untuk melihat grafik dan riwayat"
        title="Sensor"
      />
      <SensorGrid
        onSelect={setSelectedSensor}
        sensors={sensors}
        staleAfterMs={staleAfterMs}
      />
    </section>
  ) : (
    <Card className="flex min-h-[200px] items-center justify-center px-5 text-center text-sm text-muted-foreground">
      {loading ? (
        <LoadingText label="Memuat data sensor…" />
      ) : error ? null : (
        "Belum ada sensor untuk device ini"
      )}
    </Card>
  )

  const deviceUp = selectedDevice?.status === "up"
  const deviceDown = selectedDevice?.status === "down"

  return (
    <section className="space-y-4">
      {/* Console masthead: device identity on the ink bar, health on the right,
          and the live counters on one baseline. PRTG puts the device at the top
          of the page and everything below it belongs to that device; this says
          the same with one block instead of a title plus a form card. */}
      <section className="border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-border bg-primary px-4 py-2 text-primary-foreground">
          <p className="flex items-center gap-2 font-mono text-[10px] font-bold tracking-[0.18em] uppercase">
            <Activity aria-hidden="true" className="size-3.5" />
            Sensor ·{" "}
            {group === "all"
              ? "semua group"
              : group === "none"
                ? "tanpa group"
                : (corporateNames[group] ?? "group")}
          </p>
          <p className="flex items-center gap-2 font-mono text-[10px] font-bold tracking-[0.18em] uppercase">
            <span
              aria-hidden="true"
              className={`size-2 ${loading ? "animate-pulse bg-foreground" : deviceDown ? "bg-destructive" : "bg-success"}`}
            />
            {loading
              ? "Memuat…"
              : deviceDown
                ? "Device offline"
                : deviceUp
                  ? "Live · poll 30 dtk"
                  : "Status tidak diketahui"}
          </p>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-4 p-4 sm:p-5">
          <div className="min-w-0">
            <h1 className="truncate font-heading text-2xl leading-none tracking-tight uppercase sm:text-3xl">
              {selectedDevice?.name ?? "Sensor"}
            </h1>
            <p className="mt-2 font-mono text-xs text-muted-foreground">
              {selectedDevice
                ? `${availableGroups.length} grup · ${interfaces.length} interface · interval ${selectedDevice.interval_seconds ?? 300} dtk`
                : "Pilih device untuk melihat sensor."}
            </p>
          </div>
          <Button
            variant="outline"
            className="min-h-10"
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
      </section>
      {before}
      {sensorsWidget}
      {/* Remounted per sensor: the dialog seeds its range from the sensor's own
          freshness, so a picked tile must never inherit the previous one's. */}
      <SensorDialog
        createdAt={selectedDevice?.created_at}
        key={selectedSensor?.key ?? "none"}
        onClose={() => setSelectedSensor(null)}
        resolver={resolver}
        sensor={selectedSensor}
        targetId={targetId}
      />
    </section>
  )
}
