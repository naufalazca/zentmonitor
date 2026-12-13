"use client"

import { useEffect, useMemo, useState } from "react"
import { Activity, ChevronRight, LayoutGrid, Settings2, Trash2 } from "lucide-react"

import {
  fetchAvailableMetrics,
  fetchMetrics,
  type Device,
  type GraphWidgetConfig,
  type GraphWidgetDevice,
  type Metric,
  type MetricGroup,
  type SeriesStat,
} from "@/lib/api"

import { Alert } from "@/components/ui/alert"
import { PanelBar } from "@/components/base/panel"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { LoadingText } from "@/components/ui/spinner"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

import {
  ChartGrid,
  downSpans,
  hiddenMetrics,
  type ChartSpec,
} from "../graph/chart"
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
  devices: [],
}

const builders: Record<string, (points: Metric[]) => ChartSpec[]> = {
  system: buildSystemCharts,
  cpu: buildCpuCharts,
  memory: buildMemoryCharts,
  health: buildHealthCharts,
  olt: buildOltCharts,
  other: buildOtherCharts,
}

type DeviceData = {
  groups: MetricGroup[]
  points: Metric[]
  stats: SeriesStat[]
  effectiveBucketSeconds?: number
  loading: boolean
  error: string | null
}

const emptyData: DeviceData = {
  groups: [],
  points: [],
  stats: [],
  loading: false,
  error: null,
}

function groupMapOf(groups: MetricGroup[]) {
  const map = new Map<string, string>()
  for (const group of groups)
    for (const metric of group.metrics) map.set(metric.name, group.group)
  return map
}

// Charts still render per poll group: a widget may mix metrics from different
// groups, so bucket the selected points by group and let each builder shape its
// own cards. Scoped per device so series from different devices never merge.
function chartsFor(
  points: Metric[],
  groupByMetric: Map<string, string>,
  metrics: string[],
  interfaces: string[]
): ChartSpec[] {
  const selected = new Set(metrics)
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
    if (group === "interfaces" || group === "interface-health") {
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
}

// Same contract as SensorDialog: icmp.up is fetched but never plotted as a
// line. Copying its timestamps into every chart lets ChartCard tell a full
// outage ("Perangkat down sepanjang rentang ini") from "no data", while
// downSpans gives each chart the red bands the sensor dialog already draws.
// Value-less rows only, or an icmp series key would collide with a real one.
function withOutages(specs: ChartSpec[], points: Metric[]): ChartSpec[] {
  const down = downSpans(points, Date.now())
  if (!down.length) return specs
  const stamps = points
    .filter((point) => point.metric === "icmp.up")
    .map((point) => ({ timestamp: Date.parse(point.ts) }))
    .filter((row) => Number.isFinite(row.timestamp))
  return specs.map((spec) => {
    const seen = new Set(spec.chart.data.map((row) => row.timestamp))
    return {
      ...spec,
      chart: {
        ...spec.chart,
        data: [
          ...spec.chart.data,
          ...stamps.filter((row) => !seen.has(row.timestamp)),
        ].sort((a, b) => Number(a.timestamp) - Number(b.timestamp)),
      },
      down,
    }
  })
}

// Latest icmp.up sample says whether the device is reachable right now. With
// no chartable points at all, this is the difference between "nothing was ever
// collected" and "the device is down" — the outage the operator is looking for.
function isDown(points: Metric[]) {
  let latest: Metric | undefined
  for (const point of points)
    if (
      point.metric === "icmp.up" &&
      (!latest || Date.parse(point.ts) > Date.parse(latest.ts))
    )
      latest = point
  return latest?.value === 0
}

function systemCardsFor(
  points: Metric[],
  groupByMetric: Map<string, string>,
  metrics: string[],
  selected: Set<string>
) {
  // ICMP latency/jitter/loss are excluded from buildSystemCharts and surface as
  // stat cards instead, so a System-only graph must render these or it looks
  // empty.
  if (!metrics.some((name) => groupByMetric.get(name) === "system")) return []
  return buildSystemCards(
    points.filter(
      (point) =>
        selected.has(point.metric) && groupByMetric.get(point.metric) === "system"
    )
  )
}

function interfaceChoicesFor(
  device: Device | undefined,
  entry: GraphWidgetDevice,
  points: Metric[]
) {
  const labels = (device?.config?.interface_labels ?? {}) as Record<
    string,
    string
  >
  // The poller label is the freshest name (ifDescr + ifAlias), so it beats the
  // description stored when the device was discovered.
  const fresh = new Map<string, string>()
  for (const point of points) {
    const idx = point.labels?.ifIndex
    const name = point.labels?.name
    if (idx === undefined || typeof name !== "string" || !name) continue
    fresh.set(String(idx), name)
  }
  const labelFor = (id: string) =>
    fresh.get(id) || labels[id] || `Interface ${id}`
  const configured = (device?.config?.interfaces ?? []).map((choice) => ({
    id: String(choice),
    label: labelFor(String(choice)),
  }))
  const fromPoints = [
    ...new Set(points.map((point) => String(point.labels?.ifIndex ?? ""))),
  ]
    .filter(Boolean)
    .map((id) => ({ id, label: labelFor(id) }))
  const base = configured.length ? configured : fromPoints
  const cached = entry.interfaces.map((choice) => ({
    id: choice,
    label: labelFor(choice),
  }))
  const seen = new Set(cached.map((item) => item.id))
  return [...cached, ...base.filter((item) => !seen.has(item.id))]
}

type Pending = { metrics?: string[]; interfaces?: string[] }

// DashboardGraph is a self-contained widget: each device and its selected
// metric names and interfaces come from the widget's own config, which
// WidgetBoard owns. Nothing is read from or written to localStorage, so two
// widgets never share state. A metric's poll group is only used to pick the
// right chart builder and to bucket points, never as the saved selection.
export function DashboardGraph({
  devices,
  id,
  editing,
  config,
  rangeMs,
  onConfigChange,
  onInterval,
  template = "graph",
}: {
  devices: Device[]
  id: string
  editing: boolean
  config: GraphWidgetConfig
  // Page-wide range, owned by Dashboard: every widget on the page shows the
  // same window, so it is never saved per widget.
  rangeMs: number
  onConfigChange: (config: GraphWidgetConfig) => void
  // Reported up so the page's single interval readout reflects the bucket the
  // backend actually used (the backend owns bucket selection).
  onInterval?: (seconds: number | undefined) => void
  template?: "graph" | "card"
}) {
  const [deviceData, setDeviceData] = useState<Record<string, DeviceData>>({})
  // Wizard selections live locally until the user commits them to config, so
  // the step panels do not vanish the moment a checkbox flips. Missing keys
  // fall back to the committed selection on the entry.
  const [pending, setPending] = useState<Record<string, Pending>>({})

  const entries = config.devices
  // Saved JSON may omit an entry's arrays; default them once so every consumer
  // below and the fetch effect can call .length/.join safely.
  const configured = (entries ?? [])
    .filter((entry) => entry.deviceId)
    .map((entry) => ({
      ...entry,
      metrics: entry.metrics ?? [],
      groups: entry.groups ?? [],
      interfaces: entry.interfaces ?? [],
    }))
  // Stable primitive; the fetch effect must not re-run on every render because
  // config arrays get a new identity whenever WidgetBoard applies a patch.
  const devicesKey = configured
    .map(
      (entry) =>
        `${entry.deviceId}|${entry.metrics.join(",")}|${entry.interfaces.join(",")}|${(entry.groups ?? []).join(",")}`
    )
    .join(";")
  const totalMetrics = configured.reduce(
    (sum, entry) => sum + entry.metrics.length,
    0
  )

  useEffect(() => {
    const active = (config.devices ?? [])
      .filter((entry) => entry.deviceId)
      .map((entry) => ({
        ...entry,
        metrics: entry.metrics ?? [],
        groups: entry.groups ?? [],
        interfaces: entry.interfaces ?? [],
      }))
    if (!active.length) return
    let cancelled = false

    const run = async () => {
      setDeviceData((current) => {
        const next = { ...current }
        for (const entry of active)
          next[entry.deviceId] = {
            ...(next[entry.deviceId] ?? emptyData),
            loading: true,
            error: null,
          }
        return next
      })

      // Phase A: load each device's available metrics, then migrate legacy
      // groups and prune selections the device no longer reports.
      const available = new Map<string, MetricGroup[]>()
      const failures = new Map<string, string>()
      await Promise.all(
        active.map(async (entry) => {
          try {
            available.set(
              entry.deviceId,
              await fetchAvailableMetrics(entry.deviceId)
            )
          } catch (reason) {
            failures.set(
              entry.deviceId,
              reason instanceof Error ? reason.message : "Unable to load metrics"
            )
          }
        })
      )
      if (cancelled) return

      let changed = false
      const migrated = active.map((entry) => {
        const groups = available.get(entry.deviceId)
        // An empty list usually means the device has not been polled yet;
        // pruning against it would silently wipe the saved selection.
        if (!groups || !groups.length) return entry
        if (!entry.metrics.length && entry.groups?.length) {
          const expanded = groups
            .filter((group) => entry.groups!.includes(group.group))
            .flatMap((group) =>
              group.metrics
                .map((metric) => metric.name)
                .filter((name) => !hiddenMetrics.has(name))
            )
          changed = true
          return { ...entry, metrics: expanded, groups: [] }
        }
        const present = new Set(
          groups.flatMap((group) => group.metrics.map((metric) => metric.name))
        )
        const kept = entry.metrics.filter((name) => present.has(name))
        if (kept.length !== entry.metrics.length) {
          changed = true
          return { ...entry, metrics: kept }
        }
        return entry
      })
      if (changed) {
        onConfigChange({ devices: migrated })
        return
      }

      // Phase B: fetch points per device. Errors stay per device so one failing
      // device does not hide the others' panels.
      const updates: Record<string, Partial<DeviceData>> = {}
      await Promise.all(
        active.map(async (entry) => {
          const groups = available.get(entry.deviceId) ?? []
          const failure = failures.get(entry.deviceId)
          if (failure) {
            updates[entry.deviceId] = {
              groups,
              points: [],
              stats: [],
              loading: false,
              error: failure,
            }
            return
          }
          // icmp.up rides along even though it is hidden everywhere else: it is
          // the only series written while the device is down, so it is the only
          // honest source for the red outage bands (see sensors.tsx).
          const names = entry.metrics.filter((name) => !hiddenMetrics.has(name))
          if (names.length) names.push("icmp.up")
          if (!names.length) {
            updates[entry.deviceId] = {
              groups,
              points: [],
              stats: [],
              loading: false,
              error: null,
            }
            return
          }
          try {
            const to = new Date()
            const result = await fetchMetrics({
              targetId: entry.deviceId,
              metric: names,
              from: new Date(to.getTime() - rangeMs).toISOString(),
              to: to.toISOString(),
              limit: Math.min(20000, Math.max(1000, names.length * 2000)),
            })
            updates[entry.deviceId] = {
              groups,
              points: result.points,
              stats: result.stats,
              effectiveBucketSeconds: result.bucketSeconds,
              loading: false,
              error: null,
            }
          } catch (reason) {
            updates[entry.deviceId] = {
              groups,
              points: [],
              stats: [],
              loading: false,
              error:
                reason instanceof Error ? reason.message : "Unable to load graph",
            }
          }
        })
      )
      if (cancelled) return
      setDeviceData((current) => {
        const next = { ...current }
        for (const [deviceId, patch] of Object.entries(updates))
          next[deviceId] = { ...(next[deviceId] ?? emptyData), ...patch }
        return next
      })
    }
    void run()
    return () => {
      cancelled = true
    }
    // config.devices is summarized by devicesKey; depending on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devicesKey, rangeMs])

  const views = useMemo(() => {
    return configured.map((entry) => {
      const data = deviceData[entry.deviceId] ?? emptyData
      const groupByMetric = groupMapOf(data.groups)
      const selected = new Set(entry.metrics)
      const device = devices.find((item) => item.id === entry.deviceId)
      return {
        entry,
        device,
        name: device?.name ?? entry.deviceId,
        loading: data.loading,
        error: data.error,
        effectiveBucketSeconds: data.effectiveBucketSeconds,
        stats: data.stats,
        ready: entry.metrics.length > 0,
        down: isDown(data.points),
        charts: withOutages(
          chartsFor(data.points, groupByMetric, entry.metrics, entry.interfaces),
          data.points
        ),
        systemCards: systemCardsFor(
          data.points,
          groupByMetric,
          entry.metrics,
          selected
        ),
        cards:
          template === "card" && selected.size
            ? buildMetricCards(
                data.points.filter((point) => selected.has(point.metric)),
                entry.interfaces,
                device?.name ?? entry.deviceId
              )
            : [],
        interfaceChoices: interfaceChoicesFor(device, entry, data.points),
        groupByMetric,
      }
    })
  }, [configured, deviceData, devices, template])

  const effectiveBucketSeconds = views.find(
    (view) => view.effectiveBucketSeconds !== undefined
  )?.effectiveBucketSeconds

  useEffect(() => {
    onInterval?.(effectiveBucketSeconds)
  }, [effectiveBucketSeconds, onInterval])

  const update = (patch: Partial<GraphWidgetConfig>) => {
    // Only the new shape is written back: dropping any legacy flat fields here
    // is what migrates a saved single-device row on its next save.
    onConfigChange({ devices: patch.devices ?? config.devices ?? [] })
  }

  const updateDevice = (
    deviceId: string,
    patch: Partial<GraphWidgetDevice>
  ) => {
    update({
      devices: (config.devices ?? []).map((entry) =>
        entry.deviceId === deviceId ? { ...entry, ...patch } : entry
      ),
    })
  }

  const addDevice = (deviceId: string) => {
    if (!deviceId) return
    setPending((current) => ({
      ...current,
      [deviceId]: { metrics: [], interfaces: [] },
    }))
    update({
      devices: [
        ...(config.devices ?? []),
        { deviceId, metrics: [], interfaces: [] },
      ],
    })
  }

  const removeDevice = (deviceId: string) => {
    setPending((current) => {
      const next = { ...current }
      delete next[deviceId]
      return next
    })
    update({
      devices: (config.devices ?? []).filter((entry) => entry.deviceId !== deviceId),
    })
  }

  const pendingMetricsFor = (entry: GraphWidgetDevice) =>
    pending[entry.deviceId]?.metrics ?? entry.metrics
  const pendingInterfacesFor = (entry: GraphWidgetDevice) =>
    pending[entry.deviceId]?.interfaces ?? entry.interfaces
  const setPendingMetrics = (deviceId: string, metrics: string[]) =>
    setPending((current) => ({
      ...current,
      [deviceId]: { ...current[deviceId], metrics },
    }))
  const setPendingInterfaces = (deviceId: string, interfaces: string[]) =>
    setPending((current) => ({
      ...current,
      [deviceId]: { ...current[deviceId], interfaces },
    }))
  const togglePendingMetric = (entry: GraphWidgetDevice, name: string) => {
    const current = pendingMetricsFor(entry)
    setPendingMetrics(
      entry.deviceId,
      current.includes(name)
        ? current.filter((item) => item !== name)
        : [...current, name]
    )
  }
  const togglePendingInterface = (entry: GraphWidgetDevice, choice: string) => {
    const current = pendingInterfacesFor(entry)
    setPendingInterfaces(
      entry.deviceId,
      current.includes(choice)
        ? current.filter((item) => item !== choice)
        : [...current, choice]
    )
  }

  const addableDevices = devices.filter(
    (item) => !configured.some((entry) => entry.deviceId === item.id)
  )

  const allCards = views.flatMap((view) => view.cards)
  // Flatten every device's charts into one grid instead of stacking a section
  // per device. Names are prefixed with the device so two devices' identically
  // named charts ("Traffic") stay distinct, and each chart carries its own
  // stats so series-id matches never bleed across devices.
  const multi = configured.length > 1
  const allCharts: ChartSpec[] = views.flatMap((view) =>
    view.charts.map((spec) => ({
      ...spec,
      // Device becomes a subtitle so the title keeps naming the metric/interface.
      subtitle: multi ? view.name : spec.subtitle,
      stats: view.stats,
    }))
  )
  // buildSystemCards returns fixed keys (latency/jitter/loss); prefix them so
  // combining devices in one grid does not collide.
  const allSystemCards = views.flatMap((view) =>
    view.systemCards.map((card) =>
      multi
        ? { ...card, key: `${view.name}|${card.key}`, label: `${view.name} · ${card.label}` }
        : card
    )
  )
  const anyChart = allCharts.length > 0 || allSystemCards.length > 0
  const anyLoading = views.some((view) => view.loading)
  const deviceErrors = views.filter((view) => view.error)
  // Nothing to chart AND the last ping failed: that is an outage, not an empty
  // bundle. Mirrors the sensor page's Reachability tile instead of leaving the
  // widget blank exactly when the operator needs to see it.
  const downOnly = !anyChart && views.some((view) => view.down)

  return (
    <section className="border-2 border-border bg-card shadow-brutal">
      <PanelBar
        actions={
          configured.length > 0 ? (
            <span className="border-2 border-background/30 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums">
              {configured.length} device · {totalMetrics}
            </span>
          ) : undefined
        }
        icon={
          template === "card" ? (
            <LayoutGrid aria-hidden="true" className="size-4" />
          ) : (
            <Activity aria-hidden="true" className="size-4" />
          )
        }
        index="04"
        meta={
          template === "card"
            ? "Kartu metrik ringkas per device"
            : "Grafik metrik per device"
        }
        title={template === "card" ? "Kartu metrik" : "Grafik metrik"}
      />
      <div className="p-5 sm:p-6">
      {editing && configured.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-end gap-4">
          <Button
            variant="outline"
            className="min-h-10"
            onClick={() => {
              setPending({})
              update({ devices: [] })
            }}
          >
            <Settings2 aria-hidden="true" />
            Kosongkan
          </Button>
        </div>
      )}

      {!editing && deviceErrors.map((view) => (
        <Alert variant="destructive" className="mt-3" key={view.entry.deviceId}>
          {view.name}: {view.error}
        </Alert>
      ))}

      {!editing && (
        <div className="mt-4">
          {configured.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Belum ada metrik yang dipilih. Klik Edit tata letak untuk
              mengatur.
            </p>
          ) : template === "card" ? (
            allCards.length === 0 ? (
              anyLoading ? (
                <LoadingText
                  className="text-sm text-muted-foreground"
                  label="Memuat data metrik…"
                />
              ) : downOnly ? (
                <p className="flex items-center gap-2 text-sm font-medium text-destructive">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-none bg-destructive"
                  />
                  Device down sepanjang rentang ini.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Belum ada data untuk bundle ini.
                </p>
              )
            ) : (
              <MetricCardGrid cards={allCards} />
            )
          ) : anyLoading && !anyChart ? (
            <LoadingText
              className="text-sm text-muted-foreground"
              label="Memuat data metrik…"
            />
          ) : !anyChart ? (
            downOnly ? (
              <p className="flex items-center gap-2 text-sm font-medium text-destructive">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-none bg-destructive"
                />
                Device down sepanjang rentang ini — tidak ada sampel yang
                dikirim.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Belum ada data grafik.
              </p>
            )
          ) : (
            <div className="grid gap-6">
              <SystemCardGrid cards={allSystemCards} />
              <ChartGrid charts={allCharts} />
            </div>
          )}
        </div>
      )}

      {editing && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="grid flex-1 gap-2 text-sm font-medium">
              <span id={`dashboard-graph-add-device-label-${id}`}>
                Tambah device
              </span>
              <Select
                value=""
                onValueChange={(value) => addDevice(value ?? "")}
                disabled={!addableDevices.length}
              >
                <SelectTrigger
                  className="min-h-11 w-full"
                  aria-labelledby={`dashboard-graph-add-device-label-${id}`}
                >
                  <SelectValue>
                    {addableDevices.length
                      ? "Pilih device"
                      : "Semua device sudah dipilih"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {addableDevices.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!devices.length && (
              <p className="text-sm text-muted-foreground">
                Belum ada device.
              </p>
            )}
          </div>

          {configured.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Pilih device di atas untuk mulai memilih metrik.
            </p>
          )}

          {configured.map((entry) => {
            const view = views.find(
              (item) => item.entry.deviceId === entry.deviceId
            )
            const groups = deviceData[entry.deviceId]?.groups ?? []
            const options = groups
              .map((group) => ({
                ...group,
                metrics: group.metrics.filter(
                  (metric) => !hiddenMetrics.has(metric.name)
                ),
              }))
              .filter((group) => group.metrics.length > 0)
            const pendingMetrics = pendingMetricsFor(entry)
            const pendingInterfaces = pendingInterfacesFor(entry)
            const needsInterfaces =
              entry.metrics.some((name) => {
                const group = view?.groupByMetric.get(name)
                return group === "interfaces" || group === "interface-health"
              }) &&
              !entry.interfaces.length &&
              (view?.interfaceChoices.length ?? 0) > 0
            const loading = deviceData[entry.deviceId]?.loading ?? false

            return (
              <div
                className="border-2 border-border bg-background p-4"
                key={entry.deviceId}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {view?.name ?? entry.deviceId}
                  </p>
                  <Button
                    variant="outline"
                    className="min-h-10"
                    onClick={() => removeDevice(entry.deviceId)}
                  >
                    <Trash2 aria-hidden="true" />
                    Hapus
                  </Button>
                </div>

                {!options.length ? (
                  <p className="mt-3 text-sm text-muted-foreground">
                    {loading ? (
              <LoadingText label="Memuat metrik…" />
            ) : (
              "Tidak ada metrik untuk device ini."
            )}
                  </p>
                ) : !entry.metrics.length ? (
                  <div className="mt-3">
                    <p className="text-sm font-medium">
                      Pilih metrik yang ingin dipantau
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
                                  className={`inline-flex min-h-11 cursor-pointer items-center gap-2 border-2 px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:outline-none ${active ? "border-border bg-primary text-primary-foreground shadow-brutal-sm" : "border-border bg-card hover:bg-muted"}`}
                                  key={metric.name}
                                >
                                  <Checkbox
                                    checked={active}
                                    onCheckedChange={() =>
                                      togglePendingMetric(entry, metric.name)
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
                          setPendingInterfaces(entry.deviceId, [])
                          updateDevice(entry.deviceId, {
                            metrics: pendingMetrics,
                            interfaces: [],
                            groups: [],
                          })
                        }}
                      >
                        {pendingMetrics.some((name) => {
                          const group = view?.groupByMetric.get(name)
                          return group === "interfaces" || group === "interface-health"
                        })
                          ? "Pilih Interface"
                          : "Tampilkan"}
                        <ChevronRight aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : needsInterfaces ? (
                  <div className="mt-3">
                    <p className="text-sm font-medium">
                      Pilih interface yang ingin dipantau
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Dari konfigurasi device. Centang minimal satu.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {view!.interfaceChoices.map((item) => (
                        <label
                          className="inline-flex min-h-11 cursor-pointer items-center gap-2 border-2 border-border bg-card px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:outline-none hover:bg-muted"
                          key={item.id}
                        >
                          <Checkbox
                            checked={pendingInterfaces.includes(item.id)}
                            onCheckedChange={() =>
                              togglePendingInterface(entry, item.id)
                            }
                          />
                          {item.label}
                        </label>
                      ))}
                    </div>
                    <div className="mt-4 flex items-center gap-2">
                      <Button
                        className="min-h-11"
                        disabled={!pendingInterfaces.length}
                        onClick={() =>
                          updateDevice(entry.deviceId, {
                            interfaces: pendingInterfaces,
                          })
                        }
                      >
                        Tampilkan
                        <ChevronRight aria-hidden="true" />
                      </Button>
                      <Button
                        variant="outline"
                        className="min-h-11"
                        onClick={() => {
                          setPendingMetrics(entry.deviceId, entry.metrics)
                          setPendingInterfaces(entry.deviceId, [])
                          updateDevice(entry.deviceId, {
                            metrics: [],
                            interfaces: [],
                          })
                        }}
                      >
                        Kembali
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <p className="text-sm text-muted-foreground">
                      {entry.metrics.length} metrik dipilih
                      {entry.interfaces.length
                        ? ` · ${entry.interfaces.length} interface`
                        : ""}
                    </p>
                    <Button
                      variant="outline"
                      className="min-h-10"
                      onClick={() => {
                        setPendingMetrics(entry.deviceId, [])
                        setPendingInterfaces(entry.deviceId, [])
                        updateDevice(entry.deviceId, {
                          metrics: [],
                          interfaces: [],
                        })
                      }}
                    >
                      Ubah
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      </div>
    </section>
  )
}
