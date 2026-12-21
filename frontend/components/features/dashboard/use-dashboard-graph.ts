"use client"

import { useEffect, useMemo, useState } from "react"

import {
  fetchAvailableMetrics,
  fetchMetrics,
  type Device,
  type GraphWidgetConfig,
  type GraphWidgetDevice,
  type MetricGroup,
} from "@/lib/api"

import { buildCards } from "@/components/features/sensors/cards"
import { hiddenMetrics } from "@/components/features/sensors/chart-types"
import { createMetricResolver } from "@/components/features/sensors/views/resolver"
import {
  chartsFor,
  cardsFor,
  defaultGraphConfig,
  emptyData,
  groupMapOf,
  interfaceChoicesFor,
  isDown,
  type DeviceData,
  type Pending,
  withOutages,
} from "./dashboard-graph-data"

export { defaultGraphConfig }

// Normalises saved config so every downstream consumer can safely call
// `.length` / `.join` on metrics/groups/interfaces arrays that JSON may omit.
export function configureEntries(config: GraphWidgetConfig) {
  const entries = config.devices ?? []
  return entries
    .filter((entry) => entry.deviceId)
    .map((entry) => ({
      ...entry,
      metrics: entry.metrics ?? [],
      groups: entry.groups ?? [],
      interfaces: entry.interfaces ?? [],
    }))
}

export function useDashboardGraph(
  devices: Device[],
  id: string,
  editing: boolean,
  config: GraphWidgetConfig,
  rangeMs: number | undefined,
  template: "graph" | "card",
  onConfigChange: (config: GraphWidgetConfig) => void,
  onInterval?: (seconds: number | undefined) => void
) {
  const [deviceData, setDeviceData] = useState<Record<string, DeviceData>>({})
  // Wizard selections live locally until the user commits them to config, so
  // step panels do not vanish the moment a checkbox flips. Missing keys fall
  // back to the committed selection on entry.
  const [pending, setPending] = useState<Record<string, Pending>>({})

  const configured = configureEntries(config)
  // Stable primitive: the fetch effect must not re-run on every render because
  // config arrays get a new identity whenever WidgetBoard applies a patch.
  const devicesKey = configured
    .map(
      (entry) =>
        `${entry.deviceId}|${entry.metrics.join(",")}|${
          entry.interfaces.join(",")
        }|${(entry.groups ?? []).join(",")}`
    )
    .join(";")
  const totalMetrics = configured.reduce((sum, entry) => sum + entry.metrics.length, 0)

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

      const available = new Map<string, MetricGroup[]>()
      const failures = new Map<string, string | null>()
      await Promise.all(
        active.map(async (entry) => {
          try {
            available.set(entry.deviceId, await fetchAvailableMetrics(entry.deviceId))
          } catch (reason) {
            failures.set(
              entry.deviceId,
              reason instanceof Error ? reason.message : "Unable load metrics"
            )
          }
        })
      )
      if (cancelled) return

      let changed = false
      const migrated = active.map((entry) => {
        const groups = available.get(entry.deviceId)
        // An empty list usually means the device is not polled yet; pruning
        // against it would silently wipe a saved selection.
        if (!groups || !groups.length) return entry
        if (!entry.metrics.length && entry.groups?.length) {
          const expanded = groups
            .filter((group) => entry.groups!.includes(group.group))
            .flatMap((group) =>
              group.metrics.map((metric) => metric.name).filter(
                (name) => !hiddenMetrics.has(name)
              )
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
          // icmp.up is hidden in the charts but carries outage samples while
          // other series are absent.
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
          const to = new Date()
          try {
            const result = await fetchMetrics({
              targetId: entry.deviceId,
              metric: names,
              from: new Date(to.getTime() - rangeMs!).toISOString(),
              to: to.toISOString(),
              limit: Math.min(20000, Math.max(1000, names.length * 2000)),
            })
            updates[entry.deviceId] = {
              groups,
              points: result.points,
              stats: result.stats,
              effectiveBucketSeconds: result.bucketSeconds,
              to: to.getTime(),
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
                reason instanceof Error ? reason.message : "Unable load graph",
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
      // Frame every chart with the widget's own window, so a device added two
      // hours ago inside a 24 h range draws 24 h with a grey "belum ada data"
      // band instead of a chart that starts at its first sample.
      const range =
        data.to !== undefined
          ? { from: data.to - rangeMs!, to: data.to }
          : undefined
      const created = device?.created_at ? Date.parse(device.created_at) : NaN
      // Each device gets its own template: vendor defaults + device overrides.
      const resolver = createMetricResolver({
        vendor: device?.config?.vendor,
        override: device?.config?.sensor_template,
      })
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
          chartsFor(
            data.points,
            groupByMetric,
            entry.metrics,
            entry.interfaces,
            resolver
          ),
          data.points,
          range,
          Number.isFinite(created) ? created : undefined
        ),
        systemCards: cardsFor(
          data.points,
          groupByMetric,
          entry.metrics,
          selected,
          resolver
        ),
        cards:
          template === "card" && selected.size
            ? buildCards(
                data.points.filter((point) => selected.has(point.metric)),
                (metric) => groupByMetric.get(metric),
                resolver,
                {
                  trends: true,
                  interfaces: entry.interfaces,
                  deviceName: device?.name ?? entry.deviceId,
                }
              )
            : [],
        interfaceChoices: interfaceChoicesFor(device, entry, data.points),
        groupByMetric,
      }
    })
  }, [configured, deviceData, devices, rangeMs, template])

  const effectiveBucketSeconds = views.find(
    (view) => view.effectiveBucketSeconds !== undefined
  )?.effectiveBucketSeconds

  useEffect(() => {
    onInterval?.(effectiveBucketSeconds)
  }, [effectiveBucketSeconds, onInterval])

  const update = (patch: Partial<GraphWidgetConfig>) => {
    // Only the new shape is written back: dropping any legacy flat fields
    // migrates a saved single-device row on its next save.
    onConfigChange({
      devices: patch.devices ?? config.devices ?? [],
    })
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
      devices: (config.devices ?? []).filter(
        (entry) => entry.deviceId !== deviceId
      ),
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

  return {
    configured,
    views,
    effectiveBucketSeconds,
    deviceData,
    pending,
    totalMetrics,
    addableDevices,
    pendingMetricsFor,
    pendingInterfacesFor,
    setPendingMetrics,
    setPendingInterfaces,
    togglePendingMetric,
    togglePendingInterface,
    addDevice,
    removeDevice,
    updateDevice,
    update,
    setPending,
  }
}
