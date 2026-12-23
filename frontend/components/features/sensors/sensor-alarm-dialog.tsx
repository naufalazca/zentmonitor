"use client"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { type Sensor, type SensorAlarm } from "./sensor-types"

// Alarm rows carry a live list instead of a time series: no history fetch, no
// chart, so they own a dialog separate from SensorDialog.
export function isAlarmSensor(sensor: Sensor | null): boolean {
  if (!sensor) return false
  return (
    sensor.alarms !== undefined ||
    sensor.series.some((line) => line.metric === "olt_cdata_alarms_active")
  )
}

export function SensorAlarmDialog({
  onClose,
  sensor,
}: {
  sensor: Sensor | null
  onClose: () => void
}) {
  const alarms = sensor?.alarms
  return (
    <Dialog open={sensor !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-lg tracking-tight">
            {sensor
              ? sensor.section
                ? `${sensor.label} · ${sensor.section}`
                : sensor.label
              : "Alarm aktif"}
          </DialogTitle>
          <DialogDescription>
            {alarms
              ? `${alarms.length} alarm aktif di perangkat ini.`
              : "Daftar alarm aktif di perangkat ini."}
          </DialogDescription>
        </DialogHeader>
        {alarms ? (
          <AlarmList alarms={alarms} />
        ) : (
          <p className="border-2 border-border bg-card p-4 text-sm text-muted-foreground">
            Detail alarm belum tersedia. Tunggu poll berikutnya lalu buka ulang
            sensor ini.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

function AlarmList({ alarms }: { alarms: SensorAlarm[] }) {
  if (!alarms.length)
    return (
      <p className="border-2 border-border bg-card p-4 text-sm text-muted-foreground">
        Tidak ada alarm aktif.
      </p>
    )
  return (
    <ol className="space-y-2">
      {alarms.map((alarm, index) => (
        <li
          className="flex gap-3 border-2 border-border bg-card p-3 shadow-brutal-sm"
          key={`${alarm.name}-${alarm.instance ?? ""}-${index}`}
        >
          <span className="grid size-6 shrink-0 place-items-center bg-destructive font-mono text-xs font-bold text-destructive-foreground">
            {index + 1}
          </span>
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-semibold text-foreground">
              {alarm.name}
            </p>
            <p className="font-mono text-[11px] text-muted-foreground">
              {[
                alarm.instance,
                alarm.level !== undefined ? `Level ${alarm.level}` : "",
              ]
                .filter(Boolean)
                .join(" · ") || "—"}
            </p>
          </div>
        </li>
      ))}
    </ol>
  )
}
