"use client"

import { Check, ChevronRight, Pencil, Trash2 } from "lucide-react"

import { type Device, type GraphWidgetDevice } from "@/lib/api"
import { LoadingText } from "@/components/ui/spinner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { hiddenMetrics } from "@/components/features/sensors/chart-types"
import { cn } from "@/lib/utils"
import { type DeviceData } from "./dashboard-graph-data"

interface Props {
  entry: GraphWidgetDevice
  device: Device | undefined
  view:
    | {
        name: string
        groupByMetric: Map<string, string>
        interfaceChoices: { id: string; label: string }[]
      }
    | undefined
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

function StepChip({
  state,
  label,
}: {
  state: "done" | "active" | "upcoming"
  label: string
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 border-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase",
        state === "done" && "border-success/70 bg-success/10 text-success",
        state === "active" && "border-border bg-foreground text-background",
        state === "upcoming" &&
          "border-border/35 bg-transparent text-muted-foreground"
      )}
    >
      {state === "done" && <Check aria-hidden="true" className="size-3" />}
      {label}
    </span>
  )
}

export function DevicePanel({
  entry,
  device,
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

  const metricLabels = new Map<string, string>()
  for (const group of groups) {
    for (const metric of group.metrics) {
      metricLabels.set(metric.name, metric.display)
    }
  }
  const interfaceLabels = new Map<string, string>(
    (view?.interfaceChoices ?? []).map((item) => [item.id, item.label])
  )

  const pendingMetrics = pendingMetricsFor(entry)
  const pendingInterfaces = pendingInterfacesFor(entry)
  const needsInterfaces =
    entry.metrics.some((name) => {
      const group = view?.groupByMetric.get(name)
      return group === "interfaces" || group === "interface-health"
    }) &&
    !entry.interfaces.length &&
    (view?.interfaceChoices.length ?? 0) > 0
  const hasInterfaceMetric = entry.metrics.some((name) => {
    const group = view?.groupByMetric.get(name)
    return group === "interfaces" || group === "interface-health"
  })
  const pendingHasInterface = pendingMetrics.some((name) => {
    const group = view?.groupByMetric.get(name)
    return group === "interfaces" || group === "interface-health"
  })
  const loading = deviceData[entry.deviceId]?.loading ?? false
  const step: "metrics" | "interfaces" | "done" = !entry.metrics.length
    ? "metrics"
    : needsInterfaces
      ? "interfaces"
      : "done"

  const statusDotClass =
    device?.status === "up"
      ? "bg-success"
      : device?.status === "down"
        ? "bg-destructive"
        : "bg-muted-foreground/60"

  const summaryTags = [
    ...entry.metrics.map((name) => metricLabels.get(name) ?? name),
    ...entry.interfaces.map((id) => interfaceLabels.get(id) ?? `If ${id}`),
  ]
  const visibleTags = summaryTags.slice(0, 6)
  const extraTagCount = Math.max(0, summaryTags.length - visibleTags.length)

  return (
    <div
      className={cn(
        "border-2 bg-background p-4",
        step === "done" ? "border-border" : "border-primary"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn("size-2 shrink-0", statusDotClass)}
          />
          <p className="truncate text-sm font-bold">
            {view?.name ?? entry.deviceId}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {step === "done" && (
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:min-h-11"
              onClick={() => {
                setPendingMetrics(entry.deviceId, entry.metrics)
                setPendingInterfaces(entry.deviceId, entry.interfaces)
                updateDevice(entry.deviceId, {
                  metrics: [],
                  interfaces: [],
                })
              }}
            >
              <Pencil aria-hidden="true" />
              Ubah
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Hapus ${view?.name ?? entry.deviceId}`}
            className="text-muted-foreground hover:text-destructive pointer-coarse:min-h-11"
            onClick={() => removeDevice(entry.deviceId)}
          >
            <Trash2 aria-hidden="true" />
            Hapus
          </Button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <StepChip label="Device" state="done" />
        <StepChip
          label={
            step === "metrics"
              ? "2. Metrik"
              : `${entry.metrics.length} Metrik`
          }
          state={step === "metrics" ? "active" : "done"}
        />
        {(pendingHasInterface || hasInterfaceMetric || entry.interfaces.length > 0) && (
          <StepChip
            label={
              step === "interfaces"
                ? "3. Interface"
                : entry.interfaces.length > 0
                  ? `${entry.interfaces.length} Interface`
                  : "3. Interface"
            }
            state={
              step === "interfaces"
                ? "active"
                : step === "done" && entry.interfaces.length > 0
                  ? "done"
                  : "upcoming"
            }
          />
        )}
      </div>

      {!options.length ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {loading ? (
            <LoadingText label="Memuat metrik…" />
          ) : (
            "Tidak ada metrik untuk device ini."
          )}
        </p>
      ) : step === "metrics" ? (
        <div className="mt-4">
          <p className="text-xs font-semibold text-muted-foreground">
            Centang metrik yang ingin dipantau pada device ini:
          </p>
          <div className="mt-3 space-y-3.5">
            {options.map((group) => {
              const visibleMetrics = group.metrics.filter(
                (metric) => !hiddenMetrics.has(metric.name)
              )
              return (
                <div className="space-y-1.5" key={group.group}>
                  <p className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                    {group.label}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {visibleMetrics.map((metric) => {
                      const checked = pendingMetrics.includes(metric.name)
                      return (
                        <label
                          className={cn(
                            "inline-flex min-h-10 cursor-pointer items-center gap-2 border-2 px-3 py-1.5 text-xs font-semibold transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:outline-none pointer-coarse:min-h-11",
                            checked
                              ? "border-border bg-primary text-primary-foreground"
                              : "border-border/45 bg-card text-foreground hover:border-border hover:bg-muted"
                          )}
                          key={metric.name}
                        >
                          <Checkbox
                            checked={checked}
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
              )
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/20 pt-3">
            <Button
              className="min-h-10 pointer-coarse:min-h-11"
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
              {pendingHasInterface ? "Pilih Interface" : "Tampilkan"}{" "}
              <ChevronRight aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              className="min-h-10 pointer-coarse:min-h-11"
              onClick={() => removeDevice(entry.deviceId)}
            >
              Hapus device
            </Button>
          </div>
        </div>
      ) : step === "interfaces" ? (
        <div className="mt-4">
          <p className="text-xs font-semibold text-muted-foreground">
            Pilih interface yang ingin dipantau (minimal satu):
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {view!.interfaceChoices.map((item) => {
              const checked = pendingInterfaces.includes(item.id)
              return (
                <label
                  className={cn(
                    "inline-flex min-h-10 cursor-pointer items-center gap-2 border-2 px-3 py-1.5 text-xs font-semibold transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:outline-none pointer-coarse:min-h-11",
                    checked
                      ? "border-border bg-primary text-primary-foreground"
                      : "border-border/45 bg-card text-foreground hover:border-border hover:bg-muted"
                  )}
                  key={item.id}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() =>
                      togglePendingInterface(entry, item.id)
                    }
                  />
                  {item.label}
                </label>
              )
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/20 pt-3">
            <Button
              className="min-h-10 pointer-coarse:min-h-11"
              disabled={!pendingInterfaces.length}
              onClick={() =>
                updateDevice(entry.deviceId, { interfaces: pendingInterfaces })
              }
            >
              Tampilkan <ChevronRight aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              className="min-h-10 pointer-coarse:min-h-11"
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
        <div className="mt-3 flex flex-wrap gap-1.5">
          {visibleTags.map((tag, idx) => (
            <span
              className="border border-border/50 bg-card px-2 py-0.5 font-mono text-[11px] font-medium text-foreground"
              key={`${tag}-${idx}`}
            >
              {tag}
            </span>
          ))}
          {extraTagCount > 0 && (
            <span className="border border-border/40 bg-muted px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
              +{extraTagCount} lainnya
            </span>
          )}
        </div>
      )}
    </div>
  )
}
