"use client"

import { useMemo, useState } from "react"
import { ArrowUpRight, ChevronDown, ChevronUp } from "lucide-react"

import { SensorSparkline } from "./sensor-sparkline"
import { statusText, type Sensor } from "./sensor-types"
import {
  absoluteTimeLabel,
  extractUtilizationPct,
  pctBarClass,
  relativeShort,
  resolveSensorState,
  stateBadgeClass,
  stateBarClass,
  stateCardBorderClass,
  valueToneClass,
} from "./sensor-ui"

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

  add(sensors.find((s) => s.group === "availability"))
  add(sensors.find((s) => s.key === "merged|ping" || s.group === "latency"))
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
  add(
    sensors.find((s) => s.group === "cpu") ??
      sensors.find((s) => s.group === "memory" || s.key.startsWith("volume|"))
  )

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
    <section aria-label="Ringkasan grafik langsung" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="font-heading text-xs uppercase tracking-wide">
            Ringkasan Langsung
          </h2>
          <span className="font-mono text-[10px] text-muted-foreground">
            Metrik inti device
          </span>
        </div>
        <button
          aria-expanded={open}
          className="inline-flex min-h-7 cursor-pointer items-center gap-1 border border-border bg-card px-2 font-mono text-[10px] font-bold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
            const { state, empty, stale } = resolveSensorState(
              sensor,
              staleAfterMs
            )
            const rel = empty ? null : relativeShort(sensor.ts)
            const pct = extractUtilizationPct(sensor)
            const valueLines =
              sensor.key === "merged|ping"
                ? (["Latency", "Jitter"] as const).flatMap((word) => {
                    const hit = sensor.valueLines.find((line) =>
                      line.text.startsWith(`${word} `)
                    )
                    return hit ? [hit] : []
                  })
                : sensor.valueLines
            const sparkTone =
              state === "down"
                ? "down"
                : state === "warning" || state === "stale"
                  ? "warning"
                  : state === "unknown"
                    ? "unknown"
                    : sensor.key === "merged|ping"
                      ? "info"
                      : "up"

            return (
              <button
                aria-label={`${sensor.section ? `${sensor.label} ${sensor.section}` : sensor.label}: ${sensor.spokenText}. ${statusText[state]}. Buka grafik riwayat.`}
                className={`group flex min-w-0 cursor-pointer flex-col overflow-hidden border-2 bg-card text-left transition-shadow hover:shadow-brutal-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${stateCardBorderClass(state)}`}
                key={sensor.key}
                onClick={() => onSelect(sensor)}
                type="button"
              >
                <span
                  aria-hidden="true"
                  className={`block h-1 w-full ${stateBarClass(state)}`}
                />
                <div className="flex flex-1 flex-col gap-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-[10px] font-bold tracking-wide text-muted-foreground uppercase">
                        {sensor.label}
                      </p>
                      {sensor.section ? (
                        <p className="truncate text-xs font-semibold text-foreground">
                          {sensor.section}
                        </p>
                      ) : null}
                    </div>
                    <span
                      className={`shrink-0 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${stateBadgeClass(state)}`}
                    >
                      {statusText[state]}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 font-mono text-base font-bold leading-snug tabular-nums">
                      {empty ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        valueLines.slice(0, 2).map((line, index) => (
                          <span
                            className={
                              valueToneClass(line.tone) ?? "text-foreground"
                            }
                            key={`${line.text}-${index}`}
                          >
                            {line.text}
                          </span>
                        ))
                      )}
                    </div>
                    {pct !== null && (
                      <div
                        aria-hidden="true"
                        className="h-1.5 w-full overflow-hidden border border-border/50 bg-background"
                      >
                        <div
                          className={`h-full ${pctBarClass(pct, state)}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="mt-auto h-7 w-full">
                    <SensorSparkline
                      fillWidth
                      height={28}
                      tone={sparkTone}
                      values={sensor.spark?.values}
                      width={180}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/35 px-3 py-1.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                  <span
                    className={
                      stale ? "truncate font-semibold text-warning" : "truncate"
                    }
                    title={absoluteTimeLabel(sensor.ts)}
                  >
                    {empty ? "Belum ada sampel" : stale ? `Lama · ${rel}` : rel}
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
