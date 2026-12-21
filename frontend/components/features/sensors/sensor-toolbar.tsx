"use client"

import { ChevronDown, Check } from "lucide-react"

import { type Device } from "@/lib/api"

import {
  formatSpeed,
  type InterfaceSpeed,
  type InterfaceStatus,
} from "./use-sensor-board"

export function SensorToolbar({
  group,
  onGroupChange,
  groupOptions,
  devices,
  targetId,
  onSelectDevice,
  hasInterfaces,
  interfaces,
  selectedInterfaces,
  onToggleInterface,
  onSetInterfaces,
  statuses,
  selectedStatuses,
  speeds,
  alarmCount,
  onFilterAlarms,
}: {
  group: string
  onGroupChange: (next: string) => void
  groupOptions: { id: string; name: string }[]
  devices: Device[]
  targetId: string
  onSelectDevice: (id: string) => void
  hasInterfaces: boolean
  interfaces: [string, string][]
  selectedInterfaces: string[]
  onToggleInterface: (id: string) => void
  onSetInterfaces: (ids: string[]) => void
  statuses: InterfaceStatus[]
  selectedStatuses: InterfaceStatus[]
  speeds: InterfaceSpeed[]
  alarmCount: number
  onFilterAlarms: () => void
}) {
  const upCount = selectedStatuses.filter((item) => item.up).length
  const downCount = selectedStatuses.length - upCount
  const totalDownCount = statuses.filter((item) => !item.up).length

  const selectAll = () => onSetInterfaces(interfaces.map(([id]) => id))
  const selectOnlyUp = () =>
    onSetInterfaces(statuses.filter((item) => item.up).map((item) => item.id))
  const selectOnlyDown = () =>
    onSetInterfaces(statuses.filter((item) => !item.up).map((item) => item.id))
  const clearSelection = () => onSetInterfaces([])

  const pickerClass =
    "h-10 cursor-pointer border-2 border-border bg-background px-2.5 text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
  const labelClass =
    "font-mono text-[10px] font-bold tracking-[0.14em] uppercase text-muted-foreground"
  const quickBtnClass =
    "min-h-8 cursor-pointer border border-border bg-background px-2.5 font-mono text-[11px] font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"

  return (
    <section
      aria-label="Filter device dan interface"
      className="border-2 border-border bg-card"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2">
          <label className={labelClass} htmlFor="graph-group-picker">
            Group
          </label>
          <select
            className={pickerClass}
            id="graph-group-picker"
            onChange={(event) => onGroupChange(event.target.value)}
            value={group}
          >
            <option value="all">Semua group</option>
            <option value="none">Tanpa group</option>
            {groupOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
          <label className={labelClass} htmlFor="graph-device-picker">
            Device
          </label>
          <select
            aria-label="Pilih device"
            className={`${pickerClass} min-w-0 flex-1 sm:w-72 sm:flex-initial`}
            id="graph-device-picker"
            onChange={(event) => onSelectDevice(event.target.value)}
            value={targetId}
          >
            {devices.length === 0 ? (
              <option value="">Tidak ada device</option>
            ) : (
              devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name} (
                  {device.status === "up"
                    ? "Online"
                    : device.status === "down"
                      ? "Offline"
                      : "Tidak diketahui"}
                  )
                </option>
              ))
            )}
          </select>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
          {selectedStatuses.length > 0 && (
            <span className="inline-flex min-h-7 items-center gap-1.5 border border-success/50 bg-success/10 px-2 font-semibold text-success">
              <span aria-hidden="true" className="size-1.5 bg-success" />
              {upCount} UP
            </span>
          )}
          {downCount > 0 && (
            <button
              className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 border border-destructive bg-destructive/15 px-2 font-semibold text-destructive transition-colors hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={onFilterAlarms}
              title="Filter daftar sensor ke status Down / Alarm"
              type="button"
            >
              <span aria-hidden="true" className="size-1.5 bg-current" />
              {downCount} DOWN
            </button>
          )}
          {alarmCount > 0 && downCount === 0 && (
            <button
              className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 border border-destructive bg-destructive/15 px-2 font-semibold text-destructive transition-colors hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={onFilterAlarms}
              title="Filter daftar sensor ke status Down / Alarm"
              type="button"
            >
              {alarmCount} alarm
            </button>
          )}
        </div>
      </div>

      {devices.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 px-4 py-2.5 text-sm text-muted-foreground">
          <span>Tidak ada device pada group ini.</span>
          {group !== "all" && (
            <button
              className={quickBtnClass}
              onClick={() => onGroupChange("all")}
              type="button"
            >
              Tampilkan semua group
            </button>
          )}
        </div>
      )}

      {hasInterfaces && interfaces.length > 0 && (
        <details className="group border-t border-border/50 px-3 py-2 sm:px-4">
          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <span className="flex flex-wrap items-center gap-2">
              <span>Pilih interface</span>
              <span className="border border-border bg-muted px-2 py-0.5 font-mono text-[11px] font-bold text-foreground tabular-nums">
                {selectedInterfaces.length}/{interfaces.length}
              </span>
              {totalDownCount > 0 && (
                <span className="border border-destructive/60 bg-destructive/15 px-2 py-0.5 font-mono text-[10px] font-bold text-destructive tabular-nums">
                  {totalDownCount} down
                </span>
              )}
            </span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>

          <div className="mt-2.5 space-y-2.5 pb-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button className={quickBtnClass} onClick={selectAll} type="button">
                Pilih semua
              </button>
              {statuses.length > 0 && (
                <>
                  <button
                    className={quickBtnClass}
                    onClick={selectOnlyUp}
                    type="button"
                  >
                    Hanya UP
                  </button>
                  {totalDownCount > 0 && (
                    <button
                      className={quickBtnClass}
                      onClick={selectOnlyDown}
                      type="button"
                    >
                      Hanya DOWN
                    </button>
                  )}
                </>
              )}
              <button
                className={quickBtnClass}
                onClick={clearSelection}
                type="button"
              >
                Kosongkan
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {interfaces.map(([id, label]) => {
                const active = selectedInterfaces.includes(id)
                const status = statuses.find((item) => item.id === id)
                const speed = speeds.find((item) => item.id === id)
                return (
                  <button
                    aria-pressed={active}
                    className={`inline-flex min-h-9 cursor-pointer items-center gap-2 border-2 px-2.5 py-1 text-left text-xs font-semibold transition-colors select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                      active
                        ? "border-primary bg-muted text-foreground"
                        : "border-border/60 bg-background text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground"
                    }`}
                    key={id}
                    onClick={() => onToggleInterface(id)}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className={`grid size-4 shrink-0 place-items-center border-2 ${
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border/70 bg-background"
                      }`}
                    >
                      {active ? <Check className="size-3" strokeWidth={3} /> : null}
                    </span>
                    <span className="max-w-44 truncate">{label}</span>
                    {status ? (
                      <span
                        className={`px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none ${
                          status.up
                            ? "bg-success text-success-foreground"
                            : "bg-destructive text-destructive-foreground"
                        }`}
                      >
                        {status.up ? "UP" : "DOWN"}
                      </span>
                    ) : null}
                    {speed ? (
                      <span className="font-mono text-[10px] font-normal text-muted-foreground tabular-nums">
                        {formatSpeed(speed.speed)}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        </details>
      )}
    </section>
  )
}
