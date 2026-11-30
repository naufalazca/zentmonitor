"use client"

import { useEffect, useMemo, useState } from "react"
import { ChevronRight, Settings2 } from "lucide-react"

import {
  fetchAvailableMetrics,
  fetchMetrics,
  type Device,
  type GraphWidgetConfig,
  type Metric,
  type MetricGroup,
} from "@/lib/api"

import { ChartGrid, hiddenMetrics, type ChartSpec } from "../graph/chart"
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

export const defaultGraphConfig: GraphWidgetConfig = {
  deviceId: "",
  groups: [],
  interfaces: [],
  rangeMs: RANGE_OPTIONS[0].value,
  bucketSeconds: INTERVAL_OPTIONS[0].value,
}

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

function metricNames(groups: MetricGroup[]): string[] {
  return groups
    .flatMap((group) => group.metrics.map((metric) => metric.name))
    .filter((name) => !hiddenMetrics.has(name))
}

// DashboardGraph is a self-contained widget: device, metric groups, interfaces,
// range, and bucket all come from its own entry config, which WidgetBoard owns.
// Nothing is read from or written to localStorage, so two graph widgets never
// share state.
export function DashboardGraph({
  devices,
  id,
  editing,
  config,
  onConfigChange,
}: {
  devices: Device[]
  id: string
  editing: boolean
  config: GraphWidgetConfig
  onConfigChange: (config: GraphWidgetConfig) => void
}) {
  const [loaded, setLoaded] = useState<{
    deviceId: string
    groups: MetricGroup[]
  }>({ deviceId: "", groups: [] })
  const [points, setPoints] = useState<Metric[]>([])
  // Wizard selections live locally until the user commits them to config, so
  // the step panels do not vanish the moment a checkbox flips.
  const [pendingGroups, setPendingGroups] = useState<string[]>(config.groups)
  const [pendingInterfaces, setPendingInterfaces] = useState<string[]>(
    config.interfaces
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [effectiveBucketSeconds, setEffectiveBucketSeconds] = useState<
    number | undefined
  >(undefined)

  const { deviceId, rangeMs, bucketSeconds } = config
  // selectedKey is a stable primitive; depending on the config array itself
  // would re-run the fetch effect on every render.
  const selectedKey = config.groups.join(",")
  const interfacesKey = config.interfaces.join(",")
  // Groups belong to the device they were fetched for; ignore a stale set the
  // instant the device changes instead of clearing it inside an effect.
  const groups = useMemo(
    () => (loaded.deviceId === deviceId ? loaded.groups : []),
    [loaded, deviceId]
  )

  useEffect(() => {
    if (!deviceId) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        const available = await fetchAvailableMetrics(deviceId)
        if (cancelled) return
        setLoaded({ deviceId, groups: available })
        setError(null)
        // Only prune when the device actually reports metrics. An empty list
        // usually means the device has not been polled yet, and wiping the
        // saved groups here would silently reset the widget to default.
        if (!available.length) return
        const kept = config.groups.filter((name) =>
          available.some((group) => group.group === name)
        )
        if (kept.length !== config.groups.length)
          onConfigChange({ ...config, groups: kept, interfaces: [] })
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
    // config.groups is pruned by this effect; depending on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId])

  useEffect(() => {
    if (!deviceId || !selectedKey || !groups.length) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        const wanted = new Set(selectedKey.split(","))
        const names = metricNames(
          groups.filter((group) => wanted.has(group.group))
        )
        if (!names.length) {
          setPoints([])
          setError(null)
          return
        }
        const to = new Date()
        const result = await fetchMetrics({
          targetId: deviceId,
          metric: names,
          from: new Date(to.getTime() - rangeMs).toISOString(),
          to: to.toISOString(),
          bucketSeconds,
          limit: Math.min(20000, Math.max(1000, names.length * 2000)),
        })
        if (cancelled) return
        setPoints(result.points)
        setEffectiveBucketSeconds(result.bucketSeconds)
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
  }, [deviceId, selectedKey, interfacesKey, rangeMs, bucketSeconds, groups])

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
        const ids = config.interfaces.length
          ? config.interfaces
          : [
              ...new Set(
                values.map((point) => String(point.labels?.ifIndex ?? ""))
              ),
            ].filter(Boolean)
        return buildInterfaceCharts(values, ids)
      }
      return buildOtherCharts(values)
    })
  }, [points, groupByMetric, selectedKey, config.interfaces])

  const update = (patch: Partial<GraphWidgetConfig>) => {
    onConfigChange({ ...config, ...patch })
  }

  const togglePendingGroup = (group: string) => {
    setPendingGroups((current) =>
      current.includes(group)
        ? current.filter((item) => item !== group)
        : [...current, group]
    )
  }

  const togglePendingInterface = (interfaceId: string) => {
    setPendingInterfaces((current) =>
      current.includes(interfaceId)
        ? current.filter((item) => item !== interfaceId)
        : [...current, interfaceId]
    )
  }

  const changeRange = (ms: number) => {
    update({ rangeMs: ms, bucketSeconds: defaultBucketForRange(ms) })
  }

  const device = devices.find((item) => item.id === deviceId)
  const labels = (device?.config?.interface_labels ?? {}) as Record<
    string,
    string
  >
  const configuredInterfaces = (device?.config?.interfaces ?? []).map((choice) => ({
    id: String(choice),
    label: labels[String(choice)] || `Interface ${String(choice)}`,
  }))
  const interfaceOptions = configuredInterfaces.length
    ? configuredInterfaces
    : [...new Set(points.map((point) => String(point.labels?.ifIndex ?? "")))]
        .filter(Boolean)
        .map((choice) => ({ id: choice, label: `Interface ${choice}` }))
  const cachedInterfaces = config.interfaces.map((choice) => ({
    id: choice,
    label: labels[choice] || `Interface ${choice}`,
  }))
  const interfaceChoices = [
    ...cachedInterfaces,
    ...interfaceOptions.filter(
      (item) => !cachedInterfaces.some((cached) => cached.id === item.id)
    ),
  ]

  const ready = Boolean(deviceId) && config.groups.length > 0

  return (
    <section className="rounded-xl border bg-background p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">
            {device
              ? `${device.name} · ${config.groups.length} graph`
              : editing
                ? "Pilih device lalu graph yang ingin dipantau"
                : "Belum dikonfigurasi"}
          </p>
        </div>
        {editing && ready && (
          <button
            className={`inline-flex min-h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors hover:bg-accent ${focusRing}`}
            onClick={() => {
              setPendingGroups([])
              setPendingInterfaces([])
              update({ deviceId: "", groups: [], interfaces: [] })
            }}
            type="button"
          >
            <Settings2 aria-hidden="true" className="size-4" />
            Ubah
          </button>
        )}
      </div>

      {!editing && ready && (
        <div className="mt-3">
          <MetricRangeControls
            bucketSeconds={bucketSeconds}
            effectiveBucketSeconds={effectiveBucketSeconds}
            idPrefix={id}
            onBucketChange={(seconds) => update({ bucketSeconds: seconds })}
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
          {!ready ? (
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

      {!editing ? null : !config.deviceId ? (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label
            className="grid flex-1 gap-2 text-sm font-medium"
            htmlFor={`dashboard-graph-device-${id}`}
          >
            Device
            <select
              className="min-h-11 rounded-md border bg-background px-3.5 py-2 text-sm font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              id={`dashboard-graph-device-${id}`}
              onChange={(event) => {
                setPendingGroups([])
                setPendingInterfaces([])
                update({
                  deviceId: event.target.value,
                  groups: [],
                  interfaces: [],
                })
              }}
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
      ) : !config.groups.length ? (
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
                  className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors ${pendingGroups.includes(group.group) ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"} ${focusRing}`}
                  key={group.group}
                >
                  <input
                    checked={pendingGroups.includes(group.group)}
                    className="size-4 accent-primary"
                    onChange={() => togglePendingGroup(group.group)}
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
              disabled={!pendingGroups.length}
              onClick={() => {
                setPendingInterfaces([])
                update({ groups: pendingGroups, interfaces: [] })
              }}
              type="button"
            >
              {pendingGroups.includes("interfaces")
                ? "Pilih Interface"
                : "Tampilkan"}
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
            <button
              className={`inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium transition-colors hover:bg-accent ${focusRing}`}
              onClick={() => {
                setPendingGroups([])
                setPendingInterfaces([])
                update({ deviceId: "", groups: [], interfaces: [] })
              }}
              type="button"
            >
              Batal
            </button>
          </div>
        </div>
      ) : config.groups.includes("interfaces") &&
        !config.interfaces.length &&
        interfaceChoices.length > 0 ? (
        <div className="mt-4">
          <p className="text-sm font-medium">Pilih interface yang ingin dipantau</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Dari konfigurasi device. Centang minimal satu.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {interfaceChoices.map((item) => (
              <label
                className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors hover:bg-muted ${focusRing}`}
                key={item.id}
              >
                <input
                  checked={pendingInterfaces.includes(item.id)}
                  className="size-4 accent-primary"
                  onChange={() => togglePendingInterface(item.id)}
                  type="checkbox"
                />
                {item.label}
              </label>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <button
              className={`inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 ${focusRing}`}
              disabled={!pendingInterfaces.length}
              onClick={() => update({ interfaces: pendingInterfaces })}
              type="button"
            >
              Tampilkan
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
            <button
              className={`inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium transition-colors hover:bg-accent ${focusRing}`}
              onClick={() => {
                setPendingGroups(config.groups)
                setPendingInterfaces([])
                update({ groups: [], interfaces: [] })
              }}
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
