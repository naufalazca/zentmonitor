"use client"

import { Activity, LayoutGrid, Settings2 } from "lucide-react"

import { type Device, type GraphWidgetConfig } from "@/lib/api"

import { Alert } from "@/components/ui/alert"
import { PanelBar } from "@/components/layout/panel"
import { Button } from "@/components/ui/button"
import { CardGrid } from "@/components/features/sensors/cards"
import { ChartGrid } from "@/components/features/sensors/chart-grid"
import { LoadingText } from "@/components/ui/spinner"

import {
  defaultGraphConfig,
  useDashboardGraph,
} from "./use-dashboard-graph"
import { DevicePanel } from "./device-panel"
import { AddDevicePicker } from "./add-device-picker"

export { defaultGraphConfig }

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
  rangeMs: number | undefined
  onConfigChange: (config: GraphWidgetConfig) => void
  onInterval?: (seconds: number | undefined) => void
  template?: "graph" | "card"
}) {
  const {
    configured,
    views,
    deviceData,
    totalMetrics,
    pendingMetricsFor,
    pendingInterfacesFor,
    setPending,
    setPendingMetrics,
    setPendingInterfaces,
    togglePendingMetric,
    togglePendingInterface,
    addDevice: addDev,
    removeDevice,
    updateDevice,
  } = useDashboardGraph(
    devices,
    id,
    editing,
    config,
    rangeMs,
    template,
    onConfigChange,
    onInterval
  )

  const deviceErrors = views.filter((view) => view.error)
  const allCharts = views.flatMap((view) =>
    view.charts.map((spec) => ({
      ...spec,
      subtitle: configured.length > 1 ? view.name : spec.subtitle,
      stats: view.stats,
    }))
  )
  const allSystemCards = views.flatMap((view) =>
    view.systemCards.map((card) =>
      configured.length > 1
        ? { ...card, key: `${view.name}|${card.key}`, label: `${view.name} · ${card.label}` }
        : card
    )
  )
  const anyChart = allCharts.length > 0 || allSystemCards.length > 0
  const anyLoading = views.some((view) => view.loading)
  const downOnly = !anyChart && views.some((view) => view.down)

  const allCards = views.flatMap((view) => view.cards)

  const update = (patch: Partial<GraphWidgetConfig>) => {
    onConfigChange({ devices: patch.devices ?? config.devices ?? [] })
  }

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
            <Button variant="outline" className="min-h-10" onClick={() => { setPending({}); update({ devices: [] }) }}>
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
                  <LoadingText className="text-sm text-muted-foreground" label="Memuat data metrik…" />
                ) : downOnly ? (
                  <p className="flex items-center gap-2 text-sm font-medium text-destructive">
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-none bg-destructive" />
                    Device down sepanjang rentang ini.
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Belum ada data untuk bundle ini.
                  </p>
                )
              ) : (
                <CardGrid cards={allCards} layout="grid" />
              )
            ) : anyLoading && !anyChart ? (
              <LoadingText className="text-sm text-muted-foreground" label="Memuat data metrik…" />
            ) : !anyChart ? (
              downOnly ? (
                <p className="flex items-center gap-2 text-sm font-medium text-destructive">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-none bg-destructive" />
                  Device down sepanjang rentang ini — tidak ada sampel yang dikirim.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Belum ada data grafik.
                </p>
              )
            ) : (
              <div className="grid gap-6">
                <CardGrid cards={allSystemCards} />
                <ChartGrid charts={allCharts} />
              </div>
            )}
          </div>
        )}

        {editing && (
          <div className="mt-5 space-y-4">
            <AddDevicePicker
              id={id}
              devices={devices}
              addableDevices={devices.filter(
                (item) => !configured.some((entry) => entry.deviceId === item.id)
              )}
              addDevice={addDev}
            />

            {configured.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Pilih device di atas untuk mulai memilih metrik.
              </p>
            )}

            {configured.map((entry) => {
              const view = views.find(
                (item) => item.entry.deviceId === entry.deviceId
              )
              return (
                <DevicePanel
                  key={entry.deviceId}
                  entry={entry}
                  device={view?.device}
                  view={view}
                  deviceData={deviceData}
                  removeDevice={removeDevice}
                  pendingMetricsFor={pendingMetricsFor}
                  pendingInterfacesFor={pendingInterfacesFor}
                  setPendingMetrics={setPendingMetrics}
                  setPendingInterfaces={setPendingInterfaces}
                  togglePendingMetric={togglePendingMetric}
                  togglePendingInterface={togglePendingInterface}
                  updateDevice={updateDevice}
                />
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
