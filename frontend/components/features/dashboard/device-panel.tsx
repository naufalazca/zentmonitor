"use client"

import { Trash2 } from "lucide-react"

import { type Device, type GraphWidgetDevice } from "@/lib/api"
import { LoadingText } from "@/components/ui/spinner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ChevronRight } from "lucide-react"
import { hiddenMetrics } from "@/components/features/sensors/chart-types"
import { type DeviceData } from "./dashboard-graph-data"

interface Props {
  entry: GraphWidgetDevice
  device: Device | undefined
  view: { name: string; groupByMetric: Map<string, string>; interfaceChoices: { id: string; label: string }[] } | undefined
  deviceData: Record<string, DeviceData>
  removeDevice: (deviceId: string) => void
  pendingMetricsFor: (entry: GraphWidgetDevice) => string[]
  pendingInterfacesFor: (entry: GraphWidgetDevice) => string[]
  setPendingMetrics: (deviceId: string, metrics: string[]) => void
  setPendingInterfaces: (deviceId: string, interfaces: string[]) => void
  togglePendingMetric: (entry: GraphWidgetDevice, name: string) => void
  togglePendingInterface: (entry: GraphWidgetDevice, choice: string) => void
  updateDevice: (deviceId: string, patch: Partial<GraphWidgetDevice>) => void
}

export function DevicePanel({
  entry,
  view,
  deviceData,
  removeDevice,
  pendingMetricsFor,
  pendingInterfacesFor,
  setPendingMetrics,
  setPendingInterfaces,
  togglePendingMetric,
  togglePendingInterface,
  updateDevice,
}: Props) {
  const groups = deviceData[entry.deviceId]?.groups ?? []
  const options = groups
    .map((group) => ({
      ...group,
      metrics: group.metrics.filter((metric) => !hiddenMetrics.has(metric.name)),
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
    <div className="border-2 border-border bg-background p-4" key={entry.deviceId}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{view?.name ?? entry.deviceId}</p>
        <Button variant="outline" className="min-h-10" onClick={() => removeDevice(entry.deviceId)}>
          <Trash2 aria-hidden="true" /> Hapus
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
          <p className="text-sm font-medium">Pilih metrik yang ingin dipantau</p>
          <div className="mt-3 space-y-4">
            {options.map((group) => {
              const visibleMetrics = group.metrics.filter(
                (metric) => !hiddenMetrics.has(metric.name)
              )
              return (
                <div key={group.group} className="space-y-1 mt-2">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    {group.label}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {visibleMetrics.map((metric) => (
                      <label
                        key={metric.name}
                        className="inline-flex min-h-11 cursor-pointer items-center gap-2 border-2 border-border bg-card px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:outline-none hover:bg-muted"
                      >
                        <Checkbox
                          checked={pendingMetrics.includes(metric.name)}
                          onCheckedChange={() =>
                            togglePendingMetric(entry, metric.name)
                          }
                        />
                        {metric.display}
                      </label>
                    ))}
                  </div>
                </div>
              )
            })}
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
                : "Tampilkan"} <ChevronRight aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => removeDevice(entry.deviceId)}
            >
              Hapus device
            </Button>
          </div>
        </div>
      ) : needsInterfaces ? (
        <div className="mt-3">
          <p className="text-sm font-medium">Pilih interface yang ingin dipantau</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Dari konfigurasi device. Centang minimal satu.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {view!.interfaceChoices.map((item) => (
              <label
                key={item.id}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 border-2 border-border bg-card px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:outline-none hover:bg-muted"
              >
                <Checkbox
                  checked={pendingInterfaces.includes(item.id)}
                  onCheckedChange={() => togglePendingInterface(entry, item.id)}
                />
                {item.label}
              </label>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button
              className="min-h-11"
              disabled={!pendingInterfaces.length}
              onClick={() => updateDevice(entry.deviceId, { interfaces: pendingInterfaces })}
            >
              Tampilkan <ChevronRight aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => {
                setPendingMetrics(entry.deviceId, entry.metrics)
                setPendingInterfaces(entry.deviceId, [])
                updateDevice(entry.deviceId, { metrics: [], interfaces: [] })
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
}
