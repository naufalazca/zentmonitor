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

import { ChartGrid, hiddenMetrics, type ChartSpec } from "../graph/chart"
import {
  INTERVAL_OPTIONS,
  MetricRangeControls,
  RANGE_OPTIONS,
  defaultBucketForRange,
} from "../graph/metric-range-controls"
import {
  buildSystemCharts,
  buildSystemCards,
  SystemCardGrid,
} from "../graph/system_graph"
import { buildMetricCards, MetricCardGrid } from "../graph/metric_cards"
import { buildCpuCharts } from "../graph/cpu_graph"
import { buildMemoryCharts } from "../graph/memory_graph"
import { buildInterfaceCharts } from "../graph/interface_graph"
import { buildHealthCharts } from "../graph/health_graph"
import { buildOltCharts } from "../graph/olt_graph"
import { buildOtherCharts } from "../graph/other_graph"

export const defaultGraphConfig: GraphWidgetConfig = {
  deviceId: "",
  metrics: [],
  interfaces: [],
  rangeMs: RANGE_OPTIONS[0].value,
  bucketSeconds: INTERVAL_OPTIONS[0].value,
}

const builders: Record<string, (points: Metric[]) => ChartSpec[]> = {
  system: buildSystemCharts,
  cpu: buildCpuCharts,
  memory: buildMemoryCharts,
  health: buildHealthCharts,
  olt: buildOltCharts,
  other: buildOtherCharts,
}

// Stable empties so a legacy config missing these fields keeps a constant
// reference instead of handing useMemo a fresh array each render.
const noMetrics: string[] = []
const noInterfaces: string[] = []

// DashboardGraph is a self-contained widget: device, selected metric names,
// interfaces, range, and bucket all come from its own entry config, which
// WidgetBoard owns. Nothing is read from or written to localStorage, so two
// widgets never share state. A metric's poll group is only used to pick the
// right chart builder and to bucket points, never as the saved selection.
export function DashboardGraph({
  devices,
  id,
  editing,
  config,
  onConfigChange,
  template = "graph",
}: {
  devices: Device[]
  id: string
  editing: boolean
  config: GraphWidgetConfig
  onConfigChange: (config: GraphWidgetConfig) => void
  template?: "graph" | "card"
}) {
  const [loaded, setLoaded] = useState<{
    deviceId: string
    groups: MetricGroup[]
  }>({ deviceId: "", groups: [] })
  const [points, setPoints] = useState<Metric[]>([])
  const [stats, setStats] = useState<SeriesStat[]>([])
  // Wizard selections live locally until the user commits them to config, so
  // the step panels do not vanish the moment a checkbox flips.
  const [pendingMetrics, setPendingMetrics] = useState<string[]>(
    config.metrics ?? noMetrics
  )
  const [pendingInterfaces, setPendingInterfaces] = useState<string[]>(
    config.interfaces ?? noInterfaces
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [effectiveBucketSeconds, setEffectiveBucketSeconds] = useState<
    number | undefined
  >(undefined)

  const { deviceId, rangeMs, bucketSeconds } = config
  // Saved JSON can predate newer fields (metrics), so never assume arrays exist.
  const metrics = config.metrics ?? noMetrics
  const interfaces = config.interfaces ?? noInterfaces
  // selectedKey is a stable primitive; depending on the config array itself
  // would re-run the fetch effect on every render.
  const selectedKey = metrics.join(",")
  const selected = useMemo(() => new Set(metrics), [metrics])
  const interfacesKey = interfaces.join(",")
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
        // saved metrics here would silently reset the widget.
        if (!available.length) return
        const present = new Set(
          available.flatMap((group) =>
            group.metrics.map((metric) => metric.name)
          )
        )
        // Legacy rows stored bundle names in groups. Expand them to concrete
        // metric names once the device's metrics are known, then drop groups.
        if (!metrics.length && config.groups?.length) {
          const legacy = available
            .filter((group) => config.groups!.includes(group.group))
            .flatMap((group) =>
              group.metrics
                .map((metric) => metric.name)
                .filter((name) => !hiddenMetrics.has(name))
            )
          onConfigChange({ ...config, metrics: legacy, groups: [] })
          return
        }
        const kept = metrics.filter((name) => present.has(name))
        if (kept.length !== metrics.length)
          onConfigChange({ ...config, metrics: kept, interfaces: [] })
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
    // config.metrics is pruned by this effect; depending on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId])

  useEffect(() => {
    if (!deviceId || !selectedKey) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        const names = metrics.filter((name) => !hiddenMetrics.has(name))
        if (!names.length) {
          setPoints([])
          setStats([])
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
        setStats(result.stats)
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, selectedKey, interfacesKey, rangeMs, bucketSeconds, groups])

  const groupByMetric = useMemo(() => {
    const map = new Map<string, string>()
    for (const group of groups)
      for (const metric of group.metrics) map.set(metric.name, group.group)
    return map
  }, [groups])

  // Charts still render per poll group: a graph widget may mix metrics from
  // different groups, so bucket the selected points by group and let each
  // builder shape their own cards.
  const charts = useMemo(() => {
    if (!selected.size) return []
    const byGroup = new Map<string, Metric[]>()
    for (const point of points) {
      if (!selected.has(point.metric)) continue
      const group = groupByMetric.get(point.metric)
      if (!group) continue
      const bucket = byGroup.get(group)
      if (bucket) bucket.push(point)
      else byGroup.set(group, [point])
    }
    return [...byGroup.entries()].flatMap(([group, values]) => {
      const build = builders[group]
      if (build) return build(values)
      if (group === "interfaces") {
        const ids = interfaces.length
          ? interfaces
          : [
              ...new Set(
                values.map((point) => String(point.labels?.ifIndex ?? ""))
              ),
            ].filter(Boolean)
        return buildInterfaceCharts(values, ids)
      }
      return buildOtherCharts(values)
    })
  }, [points, groupByMetric, selected, interfaces])

  // ICMP latency/jitter/loss are excluded from buildSystemCharts and surface as
  // stat cards instead, so a System-only graph must render these or it looks empty.
  const systemCards = useMemo(
    () =>
      metrics.some((name) => groupByMetric.get(name) === "system")
        ? buildSystemCards(
            points.filter(
              (point) =>
                selected.has(point.metric) &&
                groupByMetric.get(point.metric) === "system"
            )
          )
        : [],
    [points, groupByMetric, metrics, selected]
  )

  const update = (patch: Partial<GraphWidgetConfig>) => {
    onConfigChange({ ...config, ...patch })
  }

  const cardMetrics = useMemo(() => {
    if (template !== "card" || !selected.size) return []
    return buildMetricCards(
      points.filter((point) => selected.has(point.metric)),
      interfaces
    )
  }, [template, points, selected, interfaces])

  const togglePendingMetric = (name: string) => {
    setPendingMetrics((current) =>
      current.includes(name)
        ? current.filter((item) => item !== name)
        : [...current, name]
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
  const configuredInterfaces = (device?.config?.interfaces ?? []).map(
    (choice) => ({
      id: String(choice),
      label: labels[String(choice)] || `Interface ${String(choice)}`,
    })
  )
  const interfaceOptions = configuredInterfaces.length
    ? configuredInterfaces
    : [...new Set(points.map((point) => String(point.labels?.ifIndex ?? "")))]
        .filter(Boolean)
        .map((choice) => ({ id: choice, label: `Interface ${choice}` }))
  const cachedInterfaces = interfaces.map((choice) => ({
    id: choice,
    label: labels[choice] || `Interface ${choice}`,
  }))
  const interfaceChoices = [
    ...cachedInterfaces,
    ...interfaceOptions.filter(
      (item) => !cachedInterfaces.some((cached) => cached.id === item.id)
    ),
  ]

  const ready = Boolean(deviceId) && metrics.length > 0
  // Browsing is still grouped, but only metrics with data on this device show,
  // and housekeeping metrics hidden from charts are not offered either.
  const options = useMemo(
    () =>
      groups
        .map((group) => ({
          ...group,
          metrics: group.metrics.filter(
            (metric) => !hiddenMetrics.has(metric.name)
          ),
        }))
        .filter((group) => group.metrics.length > 0),
    [groups]
  )
  const needsInterfaces =
    metrics.some((name) => groupByMetric.get(name) === "interfaces") &&
    !interfaces.length &&
    interfaceChoices.length > 0

  return (
    <section className="rounded-xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground">
            {device
              ? `${device.name} · ${metrics.length} ${template === "card" ? "kartu" : "grafik"}`
              : editing
                ? "Pilih device lalu metrik yang ingin dipantau"
                : "Belum dikonfigurasi"}
          </p>
        </div>
        {editing && ready && (
          <Button
            variant="outline"
            className="min-h-10"
            onClick={() => {
              setPendingMetrics([])
              setPendingInterfaces([])
              update({ deviceId: "", metrics: [], interfaces: [] })
            }}
          >
            <Settings2 aria-hidden="true" />
            Ubah
          </Button>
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
        <Alert variant="destructive" className="mt-3">
          {error}
        </Alert>
      )}

      {!editing && (
        <div className="mt-4">
          {!ready ? (
            <p className="text-sm text-muted-foreground">
              Belum ada metrik yang dipilih. Klik Edit tata letak untuk
              mengatur.
            </p>
          ) : loading &&
            (template === "card"
              ? cardMetrics.length === 0
              : charts.length === 0) ? (
            <p className="text-sm text-muted-foreground">Memuat data metrik…</p>
          ) : template === "card" ? (
            cardMetrics.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Belum ada data untuk bundle ini.
              </p>
            ) : (
              <MetricCardGrid cards={cardMetrics} />
            )
          ) : charts.length === 0 && systemCards.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Belum ada data grafik.
            </p>
          ) : (
            <div className="grid gap-6">
              <SystemCardGrid cards={systemCards} />
              <ChartGrid charts={charts} stats={stats} />
            </div>
          )}
        </div>
      )}

      {!editing ? null : !config.deviceId ? (
        <div className="mt-5 flex flex-wrap items-end gap-4">
          <div className="grid flex-1 gap-2 text-sm font-medium">
            <span id={`dashboard-graph-device-label-${id}`}>Device</span>
            <Select
              value=""
              onValueChange={(value) => {
                setPendingMetrics([])
                setPendingInterfaces([])
                update({
                  deviceId: value ?? "",
                  metrics: [],
                  interfaces: [],
                })
              }}
            >
              <SelectTrigger
                className="min-h-11 w-full"
                aria-labelledby={`dashboard-graph-device-label-${id}`}
              >
                <SelectValue>Pilih device</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {devices.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {!devices.length && (
            <p className="text-sm text-muted-foreground">Belum ada device.</p>
          )}
        </div>
      ) : options.length === 0 ? (
        <div className="mt-4">
          <p className="text-sm font-medium">
            Pilih metrik yang ingin dipantau
          </p>
          {loading && !groups.length ? (
            <p className="mt-3 text-sm text-muted-foreground">Memuat metrik…</p>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              Tidak ada metrik untuk device ini.
            </p>
          )}
        </div>
      ) : !metrics.length ? (
        <div className="mt-4">
          <p className="text-sm font-medium">
            Pilih metrik yang ingin dipantau
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Digroup per bundle untuk memudahkan pencarian. Centang metrik yang
            ingin ditampilkan.
          </p>
          <div className="mt-3 space-y-4">
            {options.map((group) => (
              <div key={group.group}>
                <p className="text-xs font-semibold text-muted-foreground">
                  {group.label}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {group.metrics.map((metric) => {
                    const active = pendingMetrics.includes(metric.name)
                    return (
                      <label
                        className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:outline-none ${active ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"}`}
                        key={metric.name}
                      >
                        <Checkbox
                          checked={active}
                          onCheckedChange={() =>
                            togglePendingMetric(metric.name)
                          }
                        />
                        {metric.display}
                      </label>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button
              className="min-h-11"
              disabled={!pendingMetrics.length}
              onClick={() => {
                setPendingInterfaces([])
                update({ metrics: pendingMetrics, interfaces: [] })
              }}
            >
              {pendingMetrics.some(
                (name) => groupByMetric.get(name) === "interfaces"
              )
                ? "Pilih Interface"
                : "Tampilkan"}
              <ChevronRight aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => {
                setPendingMetrics([])
                setPendingInterfaces([])
                update({ deviceId: "", metrics: [], interfaces: [] })
              }}
            >
              Batal
            </Button>
          </div>
        </div>
      ) : needsInterfaces ? (
        <div className="mt-4">
          <p className="text-sm font-medium">
            Pilih interface yang ingin dipantau
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Dari konfigurasi device. Centang minimal satu.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {interfaceChoices.map((item) => (
              <label
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:outline-none hover:bg-muted"
                key={item.id}
              >
                <Checkbox
                  checked={pendingInterfaces.includes(item.id)}
                  onCheckedChange={() => togglePendingInterface(item.id)}
                />
                {item.label}
              </label>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button
              className="min-h-11"
              disabled={!pendingInterfaces.length}
              onClick={() => update({ interfaces: pendingInterfaces })}
            >
              Tampilkan
              <ChevronRight aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => {
                setPendingMetrics(metrics)
                setPendingInterfaces([])
                update({ metrics: [], interfaces: [] })
              }}
            >
              Kembali
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
