"use client"

import { useEffect, useMemo, useState } from "react"
import { ChevronRight, Settings2 } from "lucide-react"

import {
  fetchAvailableMetrics,
  fetchMetrics,
  type Device,
  type Metric,
  type MetricGroup,
} from "@/lib/api"

import {
  ChartGrid,
  type ChartSpec,
} from "../graph/chart"
import {
  INTERVAL_OPTIONS,
  MetricRangeControls,
  RANGE_OPTIONS,
  defaultBucketForRange,
} from "../graph/metric-range-controls"
import { buildSystemCharts } from "../graph/system_graph"
import { buildCpuCharts } from "../graph/cpu_graph"
import { buildMemoryCharts } from "../graph/memory_graph"
import { buildInterfaceCharts } from "../graph/interface_graph"
import { buildHealthCharts } from "../graph/health_graph"
import { buildOltCharts } from "../graph/olt_graph"
import { buildOtherCharts } from "../graph/other_graph"

type GraphConfig = {
  deviceId: string
  groups: string[]
  interfaces: string[]
  rangeMs?: number
  bucketSeconds?: number
}

const defaultRangeMs = RANGE_OPTIONS[0].value
const defaultBucketSeconds = INTERVAL_OPTIONS[0].value

const storageKey = (id: string) => `zentmonitor:dashboard-graph:${id}`

const focusRing =
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

const builders: Record<string, (points: Metric[]) => ChartSpec[]> = {
  system: buildSystemCharts,
  cpu: buildCpuCharts,
  memory: buildMemoryCharts,
  health: buildHealthCharts,
  olt: buildOltCharts,
  other: buildOtherCharts,
}

function readConfig(id: string): GraphConfig | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(storageKey(id))
    if (!raw) return null
    const value = JSON.parse(raw) as GraphConfig
    if (
      !value ||
      typeof value.deviceId !== "string" ||
      !Array.isArray(value.groups) ||
      !value.groups.every((group) => typeof group === "string")
    )
      return null
    return {
      ...value,
      interfaces: Array.isArray(value.interfaces)
        ? value.interfaces.filter((id): id is string => typeof id === "string")
        : [],
      rangeMs: RANGE_OPTIONS.some((option) => option.value === value.rangeMs)
        ? (value.rangeMs as number)
        : defaultRangeMs,
      bucketSeconds: INTERVAL_OPTIONS.some(
        (option) => option.value === value.bucketSeconds
      )
        ? (value.bucketSeconds as number)
        : defaultBucketSeconds,
    }
  } catch {
    return null
  }
}

// DashboardGraph is a step-by-step widget: pick a device, then pick the metric
// groups (graphs) to watch. The choice is local to the browser so the shared
// page layout stays a plain string array.
export function DashboardGraph({
  devices,
  id,
  editing,
}: {
  devices: Device[]
  id: string
  editing: boolean
}) {
  const [config, setConfig] = useState<GraphConfig | null>(() =>
    readConfig(id)
  )
  const [groups, setGroups] = useState<MetricGroup[]>([])
  const [points, setPoints] = useState<Metric[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [effectiveBucketSeconds, setEffectiveBucketSeconds] = useState<
    number | undefined
  >(undefined)

  const deviceId = config?.deviceId ?? ""
  const rangeMs = config?.rangeMs ?? defaultRangeMs
  const bucketSeconds = config?.bucketSeconds ?? defaultBucketSeconds
  const selectedGroups = useMemo(
    () => config?.groups ?? [],
    [config]
  )

  useEffect(() => {
    if (!deviceId) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        const available = await fetchAvailableMetrics(deviceId)
        if (cancelled) return
        setGroups(available)
        setError(null)
      } catch (reason) {
        if (cancelled) return
        setError(
          reason instanceof Error ? reason.message : "Unable to load metrics"
        )
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [deviceId])

  useEffect(() => {
    if (!deviceId || !selectedGroups.length) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        const names = groups
          .filter((group) => selectedGroups.includes(group.group))
          .flatMap((group) => group.metrics.map((metric) => metric.name))
        const to = new Date()
        const result = names.length
          ? await fetchMetrics({
              targetId: deviceId,
              metric: names,
              from: new Date(to.getTime() - rangeMs).toISOString(),
              to: to.toISOString(),
              bucketSeconds,
              limit: Math.min(20000, Math.max(1000, names.length * 2000)),
            })
          : null
        if (cancelled) return
        setPoints(result?.points ?? [])
        setEffectiveBucketSeconds(result?.bucketSeconds)
        setError(null)
      } catch (reason) {
        if (cancelled) return
        setError(
          reason instanceof Error ? reason.message : "Unable to load graph"
        )
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [deviceId, groups, selectedGroups, rangeMs, bucketSeconds])

  // selectedGroups is derived from config; keep a stable key so the fetch
  // effect does not rerun on every render.
  const selectedKey = selectedGroups.join(",")

  const groupByMetric = useMemo(() => {
    const map = new Map<string, string>()
    for (const group of groups)
      for (const metric of group.metrics) map.set(metric.name, group.group)
    return map
  }, [groups])

  const charts = useMemo(() => {
    if (!selectedKey) return []
    const wanted = new Set(selectedKey.split(","))
    const byGroup = new Map<string, Metric[]>()
    for (const point of points) {
      const group = groupByMetric.get(point.metric)
      if (!group || !wanted.has(group)) continue
      const bucket = byGroup.get(group)
      if (bucket) bucket.push(point)
      else byGroup.set(group, [point])
    }
    return [...byGroup.entries()].flatMap(([group, values]) => {
      const build = builders[group]
      if (build) return build(values)
      if (group === "interfaces") {
        const ids = (config?.interfaces ?? []).length
          ? config?.interfaces ?? []
          : [
              ...new Set(
                values.map((point) => String(point.labels?.ifIndex ?? ""))
              ),
            ].filter(Boolean)
        return buildInterfaceCharts(values, ids)
      }
      return buildOtherCharts(values)
    })
  }, [points, groupByMetric, selectedKey, config?.interfaces])

  const update = (next: GraphConfig | null) => {
    const value = next && {
      ...next,
      rangeMs: next.rangeMs ?? defaultRangeMs,
      bucketSeconds: next.bucketSeconds ?? defaultBucketSeconds,
    }
    setConfig(value)
    try {
      if (value)
        window.localStorage.setItem(storageKey(id), JSON.stringify(value))
      else window.localStorage.removeItem(storageKey(id))
    } catch {
      // Private mode or full storage: the widget still works for this session.
    }
  }

  const toggleGroup = (group: string) => {
    const current = selectedGroups
    const groups = current.includes(group)
      ? current.filter((item) => item !== group)
      : [...current, group]
    update({
      deviceId,
      groups,
      interfaces: config?.interfaces ?? [],
      rangeMs,
      bucketSeconds,
    })
  }

  const toggleInterface = (id: string) => {
    const current = config?.interfaces ?? []
    update({
      deviceId,
      groups: selectedGroups,
      interfaces: current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
      rangeMs,
      bucketSeconds,
    })
  }

  const changeRange = (ms: number) => {
    update({
      deviceId,
      groups: selectedGroups,
      interfaces: config?.interfaces ?? [],
      rangeMs: ms,
      bucketSeconds: defaultBucketForRange(ms),
    })
  }

  const changeBucket = (seconds: number) => {
    update({
      deviceId,
      groups: selectedGroups,
      interfaces: config?.interfaces ?? [],
      rangeMs,
      bucketSeconds: seconds,
    })
  }

  const device = devices.find((item) => item.id === deviceId)
  const selectedDevice = devices.find((item) => item.id === deviceId)
  const labels = (selectedDevice?.config?.interface_labels ?? {}) as Record<
    string,
    string
  >
  const configInterfaces = selectedDevice?.config?.interfaces ?? []
  const configuredInterfaces = configInterfaces.map((id) => ({
    id: String(id),
    label: labels[String(id)] || `Interface ${String(id)}`,
  }))
  const interfaceOptions = configuredInterfaces.length
    ? configuredInterfaces
    : [...new Set(points.map((point) => String(point.labels?.ifIndex ?? "")))]
        .filter(Boolean)
        .map((id) => ({ id, label: `Interface ${id}` }))
  const cachedInterfaces = (config?.interfaces ?? []).map((id) => ({
    id,
    label: labels[id] || `Interface ${id}`,
  }))
  const interfaceChoices = [
    ...cachedInterfaces,
    ...interfaceOptions.filter((item) => !cachedInterfaces.some((c) => c.id === item.id)),
  ]

  return (
    <section className="rounded-xl border bg-background p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">
            {device
              ? `${device.name} · ${selectedGroups.length} graph`
              : editing
                ? "Pilih device lalu graph yang ingin dipantau"
                : "Belum dikonfigurasi"}
          </p>
        </div>
        {editing && (config?.deviceId || config?.groups.length) && (
          <button
            className={`inline-flex min-h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors hover:bg-accent ${focusRing}`}
            onClick={() => update({ deviceId: "", groups: [], interfaces: [] })}
            type="button"
          >
            <Settings2 aria-hidden="true" className="size-4" />
            Ubah
          </button>
        )}
      </div>

      {!editing && config?.deviceId && config.groups.length > 0 && (
        <div className="mt-3">
          <MetricRangeControls
            bucketSeconds={bucketSeconds}
            effectiveBucketSeconds={effectiveBucketSeconds}
            onBucketChange={changeBucket}
            onRangeChange={changeRange}
            rangeMs={rangeMs}
          />
        </div>
      )}

      {error && (
        <p className="mt-3 text-sm text-red-700 dark:text-red-300" role="alert">
          {error}
        </p>
      )}

      {!editing && (
        <div className="mt-4">
          {!config?.deviceId || !config.groups.length ? (
            <p className="text-sm text-muted-foreground">
              Belum ada graph yang dipilih. Klik Edit layout untuk mengatur.
            </p>
          ) : loading && charts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Loading metric data…</p>
          ) : charts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada data graph.</p>
          ) : (
            <ChartGrid charts={charts} />
          )}
        </div>
      )}

      {editing && !config?.deviceId ? (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="grid flex-1 gap-2 text-sm font-medium" htmlFor="dashboard-graph-device">
            Device
            <select
              className="min-h-11 rounded-md border bg-background px-3.5 py-2 text-sm font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              id="dashboard-graph-device"
              onChange={(event) =>
                update({ deviceId: event.target.value, groups: [], interfaces: [] })
              }
              value=""
            >
              <option value="">Pilih device</option>
              {devices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {!devices.length && (
            <p className="text-sm text-muted-foreground">Belum ada device.</p>
          )}
        </div>
      ) : !config?.groups.length ? (
        <div className="mt-4">
          <p className="text-sm font-medium">Pilih graph yang ingin dipantau</p>
          {loading && !groups.length ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Memuat metric…
            </p>
          ) : groups.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Tidak ada metric untuk device ini.
            </p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {groups.map((group) => (
                <label
                  className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors ${selectedGroups.includes(group.group) ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"} ${focusRing}`}
                  key={group.group}
                >
                  <input
                    checked={selectedGroups.includes(group.group)}
                    className="size-4 accent-primary"
                    onChange={() => toggleGroup(group.group)}
                    type="checkbox"
                  />
                  {group.label}
                </label>
              ))}
            </div>
          )}
          <div className="mt-4 flex items-center gap-2">
            <button
              className={`inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 ${focusRing}`}
              disabled={!selectedGroups.length}
              onClick={() =>
                update({
                  deviceId,
                  groups: selectedGroups,
                  interfaces: config?.interfaces ?? [],
                })
              }
              type="button"
            >
              {selectedGroups.includes("interfaces") ? "Pilih Interface" : "Tampilkan"}
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
            <button
              className={`inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium transition-colors hover:bg-accent ${focusRing}`}
              onClick={() => update(null)}
              type="button"
            >
              Batal
            </button>
          </div>
        </div>
      ) : selectedGroups.includes("interfaces") &&
        !(config?.interfaces ?? []).length &&
        interfaceChoices.length > 0 ? (
        <div className="mt-4">
          <p className="text-sm font-medium">Pilih interface yang ingin dipantau</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Dari konfigurasi device. Centang minimal satu.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {interfaceChoices.map((item) => (
              <label
                className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors ${"hover:bg-muted"} ${focusRing}`}
                key={item.id}
              >
                <input
                  checked={(config?.interfaces ?? []).includes(item.id)}
                  className="size-4 accent-primary"
                  onChange={() => toggleInterface(item.id)}
                  type="checkbox"
                />
                {item.label}
              </label>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <button
              className={`inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 ${focusRing}`}
              disabled={!(config?.interfaces ?? []).length}
              onClick={() => setPoints([])}
              type="button"
            >
              Tampilkan
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
            <button
              className={`inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium transition-colors hover:bg-accent ${focusRing}`}
              onClick={() => update({ deviceId, groups: [], interfaces: [] })}
              type="button"
            >
              Kembali
            </button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
