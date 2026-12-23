"use client"

import { Activity, LayoutGrid, Trash2 } from "lucide-react"

import { type Device, type GraphWidgetConfig } from "@/lib/api"

import { Alert } from "@/components/ui/alert"
import { BarStamp, PanelBar } from "@/components/layout/panel"
import { Button } from "@/components/ui/button"
import { CardGrid } from "@/components/features/sensors/cards"
import { ChartGrid } from "@/components/features/sensors/chart-grid"
import { LoadingText } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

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
  index = "04",
}: {
  devices: Device[]
  id: string
  editing: boolean
  config: GraphWidgetConfig
  rangeMs: number | undefined
  onConfigChange: (config: GraphWidgetConfig) => void
  onInterval?: (seconds: number | undefined) => void
  template?: "graph" | "card"
  index?: string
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
        ? {
            ...card,
            key: `${view.name}|${card.key}`,
            label: `${view.name} · ${card.label}`,
          }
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
    <section className="border-2 border-border bg-card">
      <PanelBar
        actions={
          configured.length > 0 ? (
            <BarStamp>
              {configured.length} device · {totalMetrics} metrik
            </BarStamp>
          ) : undefined
        }
        icon={
          template === "card" ? (
            <LayoutGrid aria-hidden="true" className="size-4" />
          ) : (
            <Activity aria-hidden="true" className="size-4" />
          )
        }
        index={index}
        meta={
          template === "card"
            ? "Kartu metrik ringkas per device"
            : "Grafik metrik per device"
        }
        title={template === "card" ? "Kartu metrik" : "Grafik metrik"}
      />
      <div className="p-4 sm:p-5">
        {!editing &&
          deviceErrors.map((view) => (
            <Alert
              variant="destructive"
              className="mb-3"
              key={view.entry.deviceId}
            >
              {view.name}: {view.error}
            </Alert>
          ))}

        {!editing && (
          <div>
            {configured.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">
                Belum ada metrik yang dipilih. Klik Edit tata letak untuk
                mengatur device dan metrik yang dipantau.
              </p>
            ) : template === "card" ? (
              allCards.length === 0 ? (
                anyLoading ? (
                  <LoadingText
                    className="py-4 text-sm text-muted-foreground"
                    label="Memuat data metrik…"
                  />
                ) : downOnly ? (
                  <p className="flex items-center gap-2 py-4 text-sm font-medium text-destructive">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-none bg-destructive"
                    />
                    Device down sepanjang rentang ini.
                  </p>
                ) : (
                  <p className="py-4 text-sm text-muted-foreground">
                    Belum ada data untuk bundle ini.
                  </p>
                )
              ) : (
                <CardGrid cards={allCards} layout="grid" />
              )
            ) : anyLoading && !anyChart ? (
              <LoadingText
                className="py-4 text-sm text-muted-foreground"
                label="Memuat data metrik…"
              />
            ) : !anyChart ? (
              downOnly ? (
                <p className="flex items-center gap-2 py-4 text-sm font-medium text-destructive">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-none bg-destructive"
                  />
                  Device down sepanjang rentang ini — tidak ada sampel yang
                  dikirim.
                </p>
              ) : (
                <p className="py-4 text-sm text-muted-foreground">
                  Belum ada data grafik.
                </p>
              )
            ) : (
              <div className="grid gap-5">
                <CardGrid cards={allSystemCards} />
                <ChartGrid charts={allCharts} />
              </div>
            )}
          </div>
        )}

        {editing && (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 border-b-2 border-border/25 pb-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0 flex-1">
                <AddDevicePicker
                  id={id}
                  devices={devices}
                  addableDevices={devices.filter(
                    (item) =>
                      !configured.some((entry) => entry.deviceId === item.id)
                  )}
                  addDevice={addDev}
                />
              </div>
              {configured.length > 0 && (
                <Button
                  variant="outline"
                  className="min-h-11 shrink-0"
                  onClick={() => {
                    setPending({})
                    update({ devices: [] })
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  Kosongkan
                </Button>
              )}
            </div>

            {configured.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">
                Pilih device di atas untuk mulai memilih metrik dan interface.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                {configured.map((entry) => {
                  const view = views.find(
                    (item) => item.entry.deviceId === entry.deviceId
                  )
                  return (
                    <div
                      className={cn(
                        "min-w-0",
                        configured.length === 1 && "xl:col-span-2"
                      )}
                      key={entry.deviceId}
                    >
                      <DevicePanel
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
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
