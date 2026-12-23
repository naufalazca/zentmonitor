"use client"

import { ArrowUpRight, Clock, TriangleAlert } from "lucide-react"

import { statusText, type Sensor } from "./sensor-types"
import {
  isAlarmState,
  resolveSensorState,
  stateBadgeClass,
  stateRank,
} from "./sensor-ui"

export function SensorExceptionStrip({
  sensors,
  staleAfterMs,
  onSelect,
  onShowAllAlarms,
}: {
  sensors: Sensor[]
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
  onShowAllAlarms: () => void
}) {
  const issues = sensors
    .map((sensor) => ({
      sensor,
      meta: resolveSensorState(sensor, staleAfterMs),
    }))
    .filter((item) => isAlarmState(item.meta.state))
    .sort((a, b) => stateRank[a.meta.state] - stateRank[b.meta.state])

  if (!issues.length) return null

  const downCount = issues.filter((item) => item.meta.state === "down").length
  const warnCount = issues.filter((item) => item.meta.state === "warning").length
  const staleCount = issues.filter((item) => item.meta.state === "stale").length

  const isCritical = downCount > 0
  const frameClass = isCritical
    ? "border-destructive bg-destructive/[0.1]"
    : "border-warning bg-warning/[0.1]"
  const iconClass = isCritical ? "text-destructive" : "text-warning"

  const summaryParts = [
    downCount > 0 ? `${downCount} down` : null,
    warnCount > 0 ? `${warnCount} warning` : null,
    staleCount > 0 ? `${staleCount} stale` : null,
  ].filter(Boolean)

  return (
    <section
      aria-label="Peringatan sensor aktif"
      className={`border-2 px-3.5 py-2.5 sm:px-4 ${frameClass}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {isCritical ? (
            <TriangleAlert
              aria-hidden="true"
              className={`size-4 shrink-0 ${iconClass}`}
            />
          ) : (
            <Clock
              aria-hidden="true"
              className={`size-4 shrink-0 ${iconClass}`}
            />
          )}
          <span className="font-mono text-xs font-bold uppercase tracking-wide text-foreground">
            Perhatian: {summaryParts.join(" · ")}
          </span>
        </div>

        <button
          className="cursor-pointer font-mono text-[11px] font-bold text-foreground underline underline-offset-4 transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={onShowAllAlarms}
          type="button"
        >
          Filter semua ({issues.length})
        </button>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {issues.slice(0, 4).map(({ sensor, meta }) => (
          <button
            className="inline-flex min-h-8 max-w-full cursor-pointer items-center gap-2 border border-border/80 bg-card px-2 py-1 text-left font-mono text-[11px] transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            key={sensor.key}
            onClick={() => onSelect(sensor)}
            type="button"
          >
            <span
              className={`shrink-0 px-1.5 py-0.5 text-[9px] font-bold uppercase ${stateBadgeClass(meta.state)}`}
            >
              {statusText[meta.state]}
            </span>
            <span className="min-w-0 truncate font-semibold text-foreground">
              {sensor.section ? `${sensor.section} · ${sensor.label}` : sensor.label}
            </span>
            <ArrowUpRight
              aria-hidden="true"
              className="size-3 shrink-0 text-muted-foreground"
            />
          </button>
        ))}
        {issues.length > 4 && (
          <button
            className="inline-flex min-h-8 cursor-pointer items-center border border-dashed border-border/80 bg-card/70 px-2.5 font-mono text-[11px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={onShowAllAlarms}
            type="button"
          >
            +{issues.length - 4} lainnya
          </button>
        )}
      </div>
    </section>
  )
}
