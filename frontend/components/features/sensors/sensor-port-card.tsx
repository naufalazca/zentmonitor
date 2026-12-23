"use client"

import { ArrowUpRight, ChevronRight } from "lucide-react"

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
  stateRank,
  type SensorVisualState,
  valueToneClass,
} from "./sensor-ui"

export function SensorPortCard({
  portName,
  speedLabel,
  linkUp,
  rows,
  staleAfterMs,
  onSelect,
}: {
  portName: string
  speedLabel?: string
  linkUp?: boolean
  rows: Sensor[]
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
}) {
  const metas = rows.map((sensor) => resolveSensorState(sensor, staleAfterMs))
  let overall: SensorVisualState = metas[0]?.state ?? "unknown"
  for (const meta of metas) {
    if (stateRank[meta.state] < stateRank[overall]) overall = meta.state
  }
  if (linkUp === false) overall = "down"

  const headerBg =
    overall === "down"
      ? "bg-destructive/[0.14]"
      : overall === "warning" || overall === "stale"
        ? "bg-warning/[0.14]"
        : "bg-muted"

  return (
    <article
      aria-label={`Port ${portName}`}
      className={`flex min-w-0 flex-col overflow-hidden border-2 bg-card shadow-brutal-sm ${stateCardBorderClass(overall)}`}
    >
      <div
        className={`flex items-start justify-between gap-2 border-b-2 border-border/80 px-3 py-2 ${headerBg}`}
      >
        <div className="min-w-0">
          <h3 className="truncate font-mono text-xs font-bold text-foreground">
            {portName}
          </h3>
          <p className="font-mono text-[10px] text-muted-foreground tabular-nums">
            {[speedLabel, `${rows.length} sensor`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span
          className={`shrink-0 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${stateBadgeClass(overall)}`}
        >
          {statusText[overall]}
        </span>
      </div>

      <ul className="divide-y divide-dashed divide-border/30">
        {rows.map((sensor, idx) => {
          const meta = metas[idx]
          const sparkTone =
            meta.state === "down"
              ? "down"
              : meta.state === "warning" || meta.state === "stale"
                ? "warning"
                : meta.state === "unknown"
                  ? "unknown"
                  : sensor.group === "interface-health"
                    ? "info"
                    : "up"

          return (
            <li key={sensor.key}>
              <button
                aria-label={`${sensor.label} ${portName}: ${sensor.spokenText}. ${statusText[meta.state]}. Tampilkan grafik.`}
                className="group flex w-full cursor-pointer items-center justify-between gap-2.5 px-3 py-2 text-left transition-colors hover:bg-muted/65 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                onClick={() => onSelect(sensor)}
                type="button"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-foreground">
                      {sensor.label}
                    </span>
                    {meta.state === "down" ||
                    meta.state === "warning" ||
                    meta.state === "stale" ? (
                      <span
                        className={`px-1 py-0.5 font-mono text-[9px] font-bold uppercase ${stateBadgeClass(meta.state)}`}
                      >
                        {statusText[meta.state]}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px] font-semibold tabular-nums">
                    {meta.empty ? (
                      <span className="text-muted-foreground">No Data</span>
                    ) : (
                      (speedLabel
                        ? sensor.valueLines.filter(
                            (line) => !line.text.endsWith(" link")
                          )
                        : sensor.valueLines
                      )
                        .slice(0, 2)
                        .map((line, lineIdx) => (
                        <span
                          className={
                            valueToneClass(line.tone) ?? "text-foreground"
                          }
                          key={`${line.text}-${lineIdx}`}
                        >
                          {line.text}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <SensorSparkline
                    height={20}
                    tone={sparkTone}
                    values={sensor.spark?.values}
                    width={54}
                  />
                  <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                  />
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </article>
  )
}

export function SensorTileCard({
  sensor,
  staleAfterMs,
  onSelect,
}: {
  sensor: Sensor
  staleAfterMs: number
  onSelect: (sensor: Sensor) => void
}) {
  const { state, empty, stale } = resolveSensorState(sensor, staleAfterMs)
  const rel = empty ? null : relativeShort(sensor.ts)
  const pct = extractUtilizationPct(sensor)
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
      onClick={() => onSelect(sensor)}
      type="button"
    >
      <span
        aria-hidden="true"
        className={`block h-1 w-full ${stateBarClass(state)}`}
      />
      <div className="flex flex-1 flex-col gap-2.5 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-mono text-[10px] font-bold tracking-wide text-muted-foreground uppercase">
              {sensor.section || sensor.group}
            </p>
            <p className="truncate text-sm font-bold text-foreground">
              {sensor.label}
            </p>
          </div>
          <span
            className={`shrink-0 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${stateBadgeClass(state)}`}
          >
            {statusText[state]}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 font-mono text-base font-bold leading-snug tabular-nums">
            {empty ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              sensor.valueLines.slice(0, 2).map((line, index) => (
                <span
                  className={valueToneClass(line.tone) ?? "text-foreground"}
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

        <div className="mt-auto h-7 w-full pt-0.5">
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
          className={stale ? "font-semibold text-warning" : undefined}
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
}
