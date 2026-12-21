"use client"

import { ChevronRight } from "lucide-react"

import { freshnessLabel } from "./chart-utils"
import { statusText, type Sensor } from "./sensor-types"

export function SensorRow({
  sensor,
  staleAfterMs,
  onSelect,
}: {
  sensor: Sensor
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
}) {
  const empty = !sensor.ts
  const fresh = empty ? null : freshnessLabel(sensor.ts, staleAfterMs)
  const stale = fresh?.startsWith("Data lama")
  const state = empty
    ? "unknown"
    : sensor.status === "down"
      ? "down"
      : stale
        ? "stale"
        : (sensor.status ?? "up")
  const tone =
    state === "down"
      ? "bg-destructive text-destructive-foreground"
      : state === "warning" || state === "stale"
        ? "bg-warning text-warning-foreground"
        : state === "unknown"
          ? "bg-muted text-muted-foreground"
          : "bg-success text-success-foreground"

  const gridClass =
    "min-h-12 grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(240px,1.6fr)_minmax(210px,1fr)_172px] xl:grid-cols-[minmax(260px,1.7fr)_minmax(230px,1fr)_172px_20px]"

  return (
    <tr className="group border-b border-border/25 last:border-b-0 hover:bg-muted/60">
      <td className="p-0" colSpan={5}>
        <button
          aria-label={`${sensor.section ? `${sensor.label} ${sensor.section}` : sensor.label}: ${sensor.spokenText}. ${statusText[state]}. Tampilkan grafik.`}
          className={`grid w-full cursor-pointer items-center gap-3 px-3 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset ${gridClass}`}
          onClick={() => onSelect(sensor)}
          type="button"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span
              className={`flex h-7 w-16 shrink-0 items-center justify-center font-mono text-[10px] font-bold uppercase ${tone}`}
            >
              {statusText[state]}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">
                {sensor.label}
              </span>
              {sensor.section ? (
                <span className="block truncate font-mono text-[11px] text-muted-foreground">
                  {sensor.section}
                </span>
              ) : null}
            </span>
          </span>

          <span className="flex flex-col items-end font-mono text-sm font-semibold tabular-nums lg:items-start">
            {empty ? (
              <span className="text-muted-foreground">-</span>
            ) : (
              sensor.valueLines.map((line, index) => (
                <span
                  className={
                    line.tone === "download"
                      ? "text-success"
                      : line.tone === "upload"
                        ? "text-destructive"
                        : undefined
                  }
                  key={`${line.text}-${index}`}
                >
                  {line.text}
                </span>
              ))
            )}
          </span>

          <span className="hidden text-right font-mono text-[11px] text-muted-foreground tabular-nums lg:block">
            {empty ? "Belum ada sampel" : fresh}
          </span>

          <ChevronRight
            aria-hidden="true"
            className="hidden size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 xl:block"
          />
        </button>
      </td>
    </tr>
  )
}
