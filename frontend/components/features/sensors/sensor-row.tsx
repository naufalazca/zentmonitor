"use client"

import { ChevronRight } from "lucide-react"

import { SensorSparkline } from "./sensor-sparkline"
import { statusText, type Sensor } from "./sensor-types"
import {
  absoluteTimeLabel,
  extractUtilizationPct,
  pctBarClass,
  relativeShort,
  resolveSensorState,
  stateBadgeClass,
  stateInsetClass,
  valueToneClass,
} from "./sensor-ui"

export const SENSOR_ROW_GRID =
  "grid-cols-[62px_minmax(0,1fr)_16px] md:grid-cols-[68px_minmax(130px,1.25fr)_minmax(150px,1.1fr)_96px_68px] xl:grid-cols-[70px_minmax(160px,1.35fr)_minmax(180px,1.1fr)_116px_74px_18px]"

export function SensorRow({
  sensor,
  staleAfterMs,
  onSelect,
  hideSection = false,
  hideLinkSpeed = false,
}: {
  sensor: Sensor
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
  hideSection?: boolean
  hideLinkSpeed?: boolean
}) {
  const { state, empty, stale } = resolveSensorState(sensor, staleAfterMs)
  const rel = empty ? null : relativeShort(sensor.ts)
  const pct = extractUtilizationPct(sensor)
  const visibleLines = hideLinkSpeed
    ? sensor.valueLines.filter((line) => !line.text.endsWith(" link"))
    : sensor.valueLines
  const sparkTone =
    state === "down"
      ? "down"
      : state === "warning" || state === "stale"
        ? "warning"
        : state === "unknown"
          ? "unknown"
          : sensor.key === "merged|ping" || sensor.group === "interface-health"
            ? "info"
            : "up"

  const spokenContext = sensor.section
    ? `${sensor.label} ${sensor.section}`
    : sensor.label

  return (
    <li className="group border-b border-border/20 last:border-b-0">
      <button
        aria-label={`${spokenContext}: ${sensor.spokenText}. ${statusText[state]}. Tampilkan grafik.`}
        className={`grid min-h-12 w-full cursor-pointer items-center gap-x-3 gap-y-1 px-3 py-2 text-left transition-colors hover:bg-muted/65 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset ${SENSOR_ROW_GRID} ${stateInsetClass(state)}`}
        onClick={() => onSelect(sensor)}
        type="button"
      >
        <span
          className={`flex h-6 w-full shrink-0 items-center justify-center font-mono text-[10px] font-bold uppercase ${stateBadgeClass(state)}`}
        >
          {statusText[state]}
        </span>

        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-foreground">
            {sensor.label}
          </span>
          {!hideSection && sensor.section ? (
            <span className="block truncate font-mono text-[11px] text-muted-foreground">
              {sensor.section}
            </span>
          ) : null}
          <span className="mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-xs font-semibold tabular-nums md:hidden">
            {empty ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              visibleLines.map((line, index) => (
                <span
                  className={valueToneClass(line.tone)}
                  key={`${line.text}-${index}`}
                >
                  {line.text}
                </span>
              ))
            )}
          </span>
        </span>

        <span className="hidden min-w-0 flex-col font-mono text-xs font-semibold tabular-nums md:flex">
          <span className="flex flex-col gap-0.5">
            {empty ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              visibleLines.map((line, index) => (
                <span
                  className={`truncate ${valueToneClass(line.tone) ?? "text-foreground"}`}
                  key={`${line.text}-${index}`}
                >
                  {line.text}
                </span>
              ))
            )}
          </span>
          {pct !== null && (
            <span
              aria-hidden="true"
              className="mt-1 block h-1.5 w-full max-w-40 overflow-hidden border border-border/50 bg-background"
            >
              <span
                className={`block h-full ${pctBarClass(pct, state)}`}
                style={{ width: `${pct}%` }}
              />
            </span>
          )}
        </span>

        <span className="hidden justify-end md:flex">
          <SensorSparkline
            height={24}
            tone={sparkTone}
            values={sensor.spark?.values}
            width={96}
          />
        </span>

        <span
          className={`hidden truncate text-right font-mono text-[11px] tabular-nums md:block ${
            stale ? "font-semibold text-warning" : "text-muted-foreground"
          }`}
          title={absoluteTimeLabel(sensor.ts)}
        >
          {empty ? "—" : stale ? `Lama · ${rel}` : rel}
        </span>

        <ChevronRight
          aria-hidden="true"
          className="size-4 justify-self-end text-muted-foreground transition-transform group-hover:translate-x-0.5 md:hidden xl:block"
        />
      </button>
    </li>
  )
}
