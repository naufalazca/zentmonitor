"use client"

import { useMemo, useState } from "react"
import { ArrowUpRight, ChevronDown, ChevronUp } from "lucide-react"

import { formatTime, freshnessLabel } from "./chart-utils"
import { statusText, type Sensor } from "./sensor-types"
import { Sparkline } from "./sparkline"
import { LIVE_WINDOW_LABEL } from "./use-sensor-board"

// Select up to 4 real, high-signal sensors for the live overview strip.
// Never invents metrics: only displays sensors present on the current device.
function pickOverviewSensors(sensors: Sensor[]): Sensor[] {
  const picked: Sensor[] = []
  const used = new Set<string>()
  const add = (sensor: Sensor | undefined) => {
    if (!sensor || used.has(sensor.key) || picked.length >= 4) return
    used.add(sensor.key)
    picked.push(sensor)
  }

  // 1. Reachability / uptime
  add(sensors.find((s) => s.group === "availability"))
  // 2. Ping latency / jitter / loss
  add(sensors.find((s) => s.key === "merged|ping" || s.group === "latency"))
  // 3. First active traffic interface (preferring one that is down or has trend data)
  add(
    sensors.find(
      (s) =>
        s.group === "interfaces" &&
        s.label === "Traffic" &&
        s.status === "down"
    ) ??
      sensors.find(
        (s) =>
          s.group === "interfaces" &&
          s.label === "Traffic" &&
          (s.spark?.values.length ?? 0) >= 2
      ) ??
      sensors.find((s) => s.group === "interfaces" && s.label === "Traffic")
  )
  // 4. CPU or memory
  add(
    sensors.find((s) => s.group === "cpu") ??
      sensors.find((s) => s.group === "memory" || s.key.startsWith("volume|"))
  )

  // Fill remaining slots with active alerts, then sensors that have real trend data
  for (const sensor of sensors) {
    if (picked.length >= 4) break
    if (sensor.status === "down" || sensor.status === "warning") add(sensor)
  }
  for (const sensor of sensors) {
    if (picked.length >= 4) break
    if ((sensor.spark?.values.length ?? 0) >= 2) add(sensor)
  }
  for (const sensor of sensors) {
    if (picked.length >= 4) break
    if (sensor.ts) add(sensor)
  }
  return picked
}

export function SensorOverview({
  sensors,
  staleAfterMs,
  onSelect,
}: {
  sensors: Sensor[]
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
}) {
  const [open, setOpen] = useState(true)
  const highlights = useMemo(() => pickOverviewSensors(sensors), [sensors])

  if (!highlights.length) return null

  return (
    <section aria-label="Ringkasan grafik langsung" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="font-heading text-sm uppercase tracking-wide">
            Ringkasan Langsung
          </h2>
          <span className="font-mono text-[11px] text-muted-foreground">
            Jendela {LIVE_WINDOW_LABEL}, pilih kartu untuk riwayat lengkap
          </span>
        </div>
        <button
          aria-expanded={open}
          className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 border border-border bg-card px-2.5 font-mono text-[11px] font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          {open ? (
            <>
              <ChevronUp aria-hidden="true" className="size-3.5" />
              Sembunyikan
            </>
          ) : (
            <>
              <ChevronDown aria-hidden="true" className="size-3.5" />
              Tampilkan ({highlights.length})
            </>
          )}
        </button>
      </div>

      {open && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {highlights.map((sensor) => {
            const empty = !sensor.ts
            const fresh = empty ? null : freshnessLabel(sensor.ts, staleAfterMs)
            const isStale = fresh?.startsWith("Data lama")
            const state = empty
              ? "unknown"
              : sensor.status === "down"
                ? "down"
                : isStale
                  ? "stale"
                  : (sensor.status ?? "up")
            const badgeTone =
              state === "down"
                ? "bg-destructive text-destructive-foreground"
                : state === "warning" || state === "stale"
                  ? "bg-warning text-warning-foreground"
                  : state === "unknown"
                    ? "bg-muted text-muted-foreground"
                    : "bg-success text-success-foreground"
            const valueLines =
              sensor.key === "merged|ping"
                ? (["Latency", "Jitter"] as const).flatMap((word) => {
                    const hit = sensor.valueLines.find((line) =>
                      line.text.startsWith(`${word} `)
                    )
                    return hit ? [hit] : []
                  })
                : sensor.valueLines
            const cardBorder =
              state === "down"
                ? "border-destructive hover:border-destructive"
                : state === "warning" || state === "stale"
                  ? "border-warning/80 hover:border-warning"
                  : "border-border hover:border-primary"

            return (
              <button
                aria-label={`${sensor.section ? `${sensor.label} ${sensor.section}` : sensor.label}: ${sensor.spokenText}. ${statusText[state]}. Buka grafik riwayat.`}
                className={`group flex min-w-0 cursor-pointer flex-col justify-between gap-3 border-2 bg-card p-3.5 text-left transition-all hover:shadow-brutal-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${cardBorder}`}
                key={sensor.key}
                onClick={() => onSelect(sensor)}
                type="button"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                      {sensor.label}
                    </p>
                    {sensor.section ? (
                      <p className="truncate text-xs font-semibold text-foreground">
                        {sensor.section}
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={`shrink-0 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${badgeTone}`}
                  >
                    {statusText[state]}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 font-mono text-lg font-bold leading-snug tabular-nums">
                    {empty ? (
                      <span className="text-muted-foreground">-</span>
                    ) : (
                      valueLines.slice(0, 2).map((line, index) => (
                        <span
                          className={
                            line.tone === "download"
                              ? "text-success"
                              : line.tone === "upload"
                                ? "text-destructive"
                                : "text-foreground"
                          }
                          key={`${line.text}-${index}`}
                        >
                          {line.text}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <div className="pt-0.5">
                  <Sparkline sensor={sensor} variant="card" />
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-2 font-mono text-[10px] text-muted-foreground tabular-nums">
                  <span className="truncate">
                    {empty
                      ? "Belum ada sampel"
                      : isStale
                        ? "Data lama"
                        : `${formatTime(Date.parse(sensor.ts))} WIB`}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-foreground opacity-75 transition-opacity group-hover:opacity-100">
                    Riwayat
                    <ArrowUpRight aria-hidden="true" className="size-3" />
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
