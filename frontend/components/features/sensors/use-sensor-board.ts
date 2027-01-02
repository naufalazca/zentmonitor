"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import {
  fetchAvailableMetrics,
  fetchCorporates,
  fetchDevices,
  fetchMetrics,
  type Device,
  type Metric,
  type MetricGroup,
} from "@/lib/api"

import { hiddenMetrics } from "./chart-types"
import { buildSensors } from "./sensor-utils"
import { createMetricResolver, type MetricResolver } from "./views/resolver"

// Single source of truth for polling and live window.
export const LIVE_WINDOW_MS = 30 * 60 * 1000
export const POLL_MS = 5 * 60 * 1000
export const POLL_INTERVAL_LABEL = "5 mnt"

export function formatSpeed(bps: number): string {
  if (bps >= 1_000_000_000) return `${(bps / 1_000_000_000).toFixed(0)} Gbps`
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(0)} Mbps`
  if (bps >= 1_000) return `${(bps / 1_000).toFixed(0)} kbps`
  return `${bps} bps`
}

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

// Newest sample time across the target's catalog. Null when the target never
// stored a metric (or the API predates last_ts).
function catalogActivity(groups: MetricGroup[], only?: string[]): number | null {
  const names = only ? new Set(only) : null
  let newest = 0
  for (const group of groups) {
    for (const metric of group.metrics) {
      if (names && !names.has(metric.name)) continue
      const ts = Date.parse(metric.last_ts ?? "")
      if (Number.isFinite(ts) && ts > newest) newest = ts
    }
  }
  return newest || null
}

export type InterfaceStatus = {
  id: string
  label: string
  up: boolean
  ts: string
}

export type InterfaceSpeed = {
  id: string
  label: string
  speed: number
}

export function useSensorBoard({
  onuSearch,
  paused,
}: {
  onuSearch: string
  paused: boolean
}) {
  const [devices, setDevices] = useState<Device[]>([])
  const [targetId, setTargetId] = useState("")
  const [available, setAvailable] = useState<MetricGroup[]>([])
  const [group, setGroup] = useState("all")
  const [corporateNames, setCorporateNames] = useState<Record<string, string>>(
    {}
  )
  const [selectedInterfaces, setSelectedInterfaces] = useState<string[]>([])
  const [points, setPoints] = useState<Metric[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)

  const requestId = useRef(0)
  const fetching = useRef(false)
  const interfacesTouched = useRef(false)
  const pointsRef = useRef<Metric[]>([])
  const devicesRef = useRef<Device[]>([])
  const targetIdRef = useRef("")
  const availableRef = useRef<MetricGroup[]>([])
  const anchoredRef = useRef(false)

  useEffect(() => {
    pointsRef.current = points
  }, [points])

  useEffect(() => {
    devicesRef.current = devices
  }, [devices])

  const load = useCallback(async (mode: "all" | "device" | "points") => {
    if (mode === "points" && !availableRef.current.length) mode = "all"
    const id = ++requestId.current
    const isInitial = !pointsRef.current.length || mode === "device"
    if (isInitial) setLoading(true)
    else setRefreshing(true)

    const to = new Date()
    try {
      if (mode === "all") {
        const nextDevices = await fetchDevices()
        if (id !== requestId.current) return
        setDevices(nextDevices)
        devicesRef.current = nextDevices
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

      if (mode === "device") {
        pointsRef.current = []
        setPoints([])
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

      const device = devicesRef.current.find((item) => item.id === selected)
      const names = metricNames(
        groups,
        createMetricResolver({
          vendor: device?.config?.vendor,
          override: device?.config?.sensor_template,
        })
      )
      const loaded: Metric[] = []
      let pending = names
      let end = to.getTime()
      // The live window only covers the last 30 minutes, but a device can go
      // partly silent (SNMP dead, ICMP alive) or fully silent while its
      // history is still worth showing. Peel off metrics the window did not
      // answer and re-query them anchored at their newest catalog sample,
      // max 3 rounds so the board stays cheap with several stale cohorts.
      for (let round = 0; round < 3 && pending.length; round++) {
        const result = await fetchMetrics({
          targetId: selected,
          metric: pending,
          from: new Date(end - LIVE_WINDOW_MS).toISOString(),
          to: new Date(end).toISOString(),
          limit: Math.min(20000, Math.max(1000, pending.length * 2000)),
        })
        if (id !== requestId.current) return
        loaded.push(...result.points)
        const seen = new Set(result.points.map((point) => point.metric))
        const missing = pending.filter((name) => !seen.has(name))
        if (!missing.length) break
        const activity = catalogActivity(groups, missing)
        if (activity === null) break
        const nextEnd = activity + 60_000
        if (nextEnd === end) break
        end = nextEnd
        pending = missing
      }
      const newest = loaded.reduce(
        (max, point) => Math.max(max, Date.parse(point.ts) || 0),
        0
      )
      // Board is "anchored" (not live) when even its newest point is older
      // than the live window: poll "all" so it snaps back as soon as the
      // device reports again.
      anchoredRef.current =
        newest > 0 && to.getTime() - newest > LIVE_WINDOW_MS
      setPoints(loaded)
      setLastUpdatedAt(new Date(newest || to.getTime()).toISOString())
      setError(null)
      setStale(false)
    } catch (reason) {
      if (id !== requestId.current) return
      setError(
        reason instanceof TypeError
          ? "Tidak dapat terhubung ke server. Periksa koneksi Anda."
          : reason instanceof Error
            ? reason.message
            : "Tidak dapat memuat data sensor."
      )
      setStale(pointsRef.current.length > 0)
    } finally {
      if (id === requestId.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void load("all"), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (fetching.current || paused) return
      fetching.current = true
      // While anchored to a silent device, poll "all": that re-reads the
      // catalog anchor so the board snaps back to live data the moment the
      // device reports again.
      void load(anchoredRef.current ? "all" : "points").finally(() => {
        fetching.current = false
      })
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load, paused])

  const selectDevice = useCallback(
    (nextId: string) => {
      targetIdRef.current = nextId
      setTargetId(nextId)
      interfacesTouched.current = false
      setSelectedInterfaces([])
      anchoredRef.current = false
      setError(null)
      setStale(false)
      void load("device")
    },
    [load]
  )

  const toggleInterface = useCallback((id: string) => {
    interfacesTouched.current = true
    setSelectedInterfaces((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    )
  }, [])

  const setInterfaceSelection = useCallback((ids: string[]) => {
    interfacesTouched.current = true
    setSelectedInterfaces(ids)
  }, [])

  const refresh = useCallback(() => {
    void load("all")
  }, [load])

  const metricGroups = useMemo(() => {
    const map = new Map<string, string>()
    for (const g of available)
      for (const metric of g.metrics) map.set(metric.name, g.group)
    return map
  }, [available])

  const availableGroups = useMemo(
    () => available.map((g) => ({ group: g.group, label: g.label })),
    [available]
  )

  const interfaces = useMemo(() => {
    const seen = new Map<string, string>()
    const device = devices.find((item) => item.id === targetId)
    const labels = (device?.config?.interface_labels ?? {}) as Record<
      string,
      string
    >
    const fresh = new Map<string, string>()
    for (const point of points) {
      const g = metricGroups.get(point.metric)
      if (g !== "interfaces" && g !== "interface-health") continue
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
        const g = metricGroups.get(point.metric)
        if (g !== "interfaces" && g !== "interface-health") continue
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

  const interfaceIdsKey = interfaces.map(([id]) => id).join(",")
  useEffect(() => {
    if (interfacesTouched.current) return
    setSelectedInterfaces(interfaceIdsKey ? interfaceIdsKey.split(",") : [])
    // targetId belongs in the deps: selectDevice() clears the selection, so a
    // switch to a device whose interface-id list is identical must still refill.
  }, [interfaceIdsKey, targetId])

  const selectedDevice = useMemo(
    () => devices.find((device) => device.id === targetId),
    [devices, targetId]
  )

  const resolver = useMemo(
    () =>
      createMetricResolver({
        vendor: selectedDevice?.config?.vendor,
        override: selectedDevice?.config?.sensor_template,
      }),
    [selectedDevice?.config?.vendor, selectedDevice?.config?.sensor_template]
  )

  const statuses = useMemo<InterfaceStatus[]>(() => {
    const latest = new Map<string, Metric>()
    for (const point of points) {
      const view = resolver.resolve(point.metric, metricGroups.get(point.metric))
      if (view.kind !== "link" || !view.stateTrue) continue
      const id = String(point.labels?.ifIndex ?? "")
      if (!id) continue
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
  }, [points, interfaces, resolver, metricGroups])

  const speeds = useMemo<InterfaceSpeed[]>(() => {
    const latest = new Map<string, { point: Metric; high: boolean }>()
    for (const point of points) {
      const view = resolver.resolve(point.metric, metricGroups.get(point.metric))
      if (view.kind !== "link" || view.unit !== "bps") continue
      const id = String(point.labels?.ifIndex ?? "")
      if (!id) continue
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
  }, [points, interfaces, resolver, metricGroups])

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

  const staleAfterMs = Math.max(
    (selectedDevice?.interval_seconds ?? 300) * 2 * 1000,
    2 * 60 * 1000
  )

  const groupOptions = useMemo(
    () =>
      Object.entries(corporateNames)
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [corporateNames]
  )

  const visibleDevices = useMemo(
    () =>
      devices.filter((device) => {
        if (group === "all") return true
        const g = device.corporate_id ?? null
        if (group === "none") return !g
        return g === group
      }),
    [devices, group]
  )

  const selectedStatuses = useMemo(
    () => statuses.filter((item) => selectedInterfaces.includes(item.id)),
    [statuses, selectedInterfaces]
  )

  const hasInterfaces = availableGroups.some(
    ({ group: g }) => g === "interfaces" || g === "interface-health"
  )
  const hasOlt = availableGroups.some(
    ({ group: g }) => g === "olt" || g === "redaman-pelanggan"
  )
  const hasTraffic = useMemo(
    () =>
      available.some((g) =>
        g.metrics.some((m) => {
          const view = resolver.resolve(m.name, g.group, m.display)
          return view.kind === "trend" && view.category === "traffic"
        })
      ),
    [available, resolver]
  )

  return {
    devices,
    visibleDevices,
    targetId,
    selectedDevice,
    selectDevice,
    group,
    setGroup,
    groupOptions,
    corporateNames,
    availableGroups,
    hasInterfaces,
    hasOlt,
    hasTraffic,
    interfaces,
    selectedInterfaces,
    toggleInterface,
    setInterfaceSelection,
    statuses,
    selectedStatuses,
    speeds,
    sensors,
    resolver,
    staleAfterMs,
    loading,
    refreshing,
    error,
    stale,
    lastUpdatedAt,
    refresh,
  }
}
