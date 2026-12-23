"use client"

import { useId, useMemo, useState } from "react"

import { type SeriesStat } from "@/lib/api"
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Label,
  Line,
  pattern,
  patterns,
  ReferenceArea,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./card"
import { seriesColor } from "./series-color"
import { ChartTooltip } from "./chart-tooltip"
import { tickStyle } from "./chart-axes"
import {
  formatDateTime,
  formatTime,
  formatTooltipTime,
  formatValue,
  formatWithUnit,
  gapSpans,
} from "./chart-utils"
import { type Axis, type Chart, type DownSpan } from "./chart-types"

const outageFill = {
  color: "color-mix(in oklab, var(--destructive) 12%, transparent)",
  definition: pattern({
    ...patterns.diagonal,
    color: "var(--destructive)",
    opacity: 0.3,
  }),
}

const newFill = {
  color: "color-mix(in oklab, var(--muted-foreground) 10%, transparent)",
  definition: pattern({
    ...patterns.diagonal,
    color: "var(--muted-foreground)",
    opacity: 0.22,
  }),
}

const ADAPTIVE_UNITS = new Set(["dBm", "°C", "ms"])

function SeriesSwatch({ color, muted }: { color: string; muted: boolean }) {
  return (
    <svg aria-hidden="true" className="h-2.5 w-4 shrink-0" viewBox="0 0 16 10">
      <rect
        fill={muted ? "var(--muted-foreground)" : color}
        height="4"
        stroke="var(--ink)"
        strokeWidth="1"
        width="14"
        x="1"
        y="3"
      />
    </svg>
  )
}

function peakAnchor(
  first: number | undefined,
  last: number | undefined,
  timestamp: number
): "start" | "end" | "middle" {
  if (first === undefined || last === undefined || last === first) return "middle"
  const pos = (timestamp - first) / (last - first)
  if (pos > 0.85) return "end"
  if (pos < 0.15) return "start"
  return "middle"
}

export function ChartCard({
  name,
  subtitle,
  chart,
  stats,
  hover,
  down,
  range,
  notBefore,
}: {
  name: string
  subtitle?: string
  chart: Chart
  stats?: SeriesStat[]
  hover: boolean
  down?: DownSpan[]
  range?: DownSpan
  notBefore?: number
}) {
  const chartId = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())

  const rateUnit =
    chart.series.find((series) => series.axis === "rate" && series.unit)
      ?.unit ?? ""
  const canToggleScale = ADAPTIVE_UNITS.has(rateUnit)
  const [scaleMode, setScaleMode] = useState<"auto" | "zero">(() =>
    rateUnit === "dBm" || rateUnit === "°C" ? "auto" : "zero"
  )

  const toggle = (key: string) => {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const first = chart.data[0]?.timestamp
  const last = chart.data[chart.data.length - 1]?.timestamp
  const longSpan =
    first !== undefined &&
    last !== undefined &&
    last - first > 24 * 60 * 60 * 1000
  const formatTick = longSpan ? formatDateTime : formatTime
  const hasData = chart.data.some((row) =>
    chart.series.some((series) => Number.isFinite(row[series.key]))
  )
  const observedFirst = chart.data[0]?.timestamp
  const observedLast = chart.data[chart.data.length - 1]?.timestamp
  const fullyDown =
    !hasData &&
    down !== undefined &&
    down.length > 0 &&
    observedFirst !== undefined &&
    observedLast !== undefined &&
    down[0].from <= observedFirst &&
    down[down.length - 1].to >= observedLast

  const startsAt =
    notBefore !== undefined && range !== undefined && notBefore > range.from
      ? Math.min(notBefore, range.to)
      : undefined
  const newSpan =
    startsAt !== undefined && range
      ? { from: range.from, to: startsAt }
      : undefined
  // Stretches with no sample from any shown series. Outage spans (red) and the
  // pre-creation stretch (grey "belum ada data") are cut out, so a plain gap is
  // explicitly "tidak dipoll" — missing collection, not a device error.
  const gaps = useMemo(() => {
    if (!hasData) return []
    const times: number[] = []
    for (const row of chart.data)
      if (chart.series.some((series) => Number.isFinite(row[series.key])))
        times.push(Number(row.timestamp))
    return gapSpans(times, range, [
      ...(down ?? []),
      ...(startsAt !== undefined && range
        ? [{ from: range.from, to: startsAt }]
        : []),
    ])
  }, [chart, down, hasData, range, startsAt])

  const tickValue = (value: number) => {
    if (rateUnit !== "s") return formatValue(value, rateUnit)
    const hours = Math.round(value / 3600)
    if (hours >= 24) {
      const days = Math.floor(hours / 24)
      const rest = hours % 24
      return rest ? `${days}d ${rest}j` : `${days}d`
    }
    return `${hours}j`
  }

  const hasCount = chart.series.some((series) => series.axis === "count")
  const visibleCount = chart.series.length - hidden.size
  // Soft area fills stay readable for 1-2 series; beyond that, plain lines
  // prevent overlapping tints from muddying the plot.
  const showArea = visibleCount <= 2

  const units = Object.fromEntries(
    chart.series.map((series) => [series.key, series.unit])
  )
  const unitList = [...new Set(chart.series.map((series) => series.unit))].filter(
    (unit) => Boolean(unit) && unit !== "s"
  )

  const rateDomain = useMemo<[number | "auto", number | "auto"]>(() => {
    if (!canToggleScale || scaleMode === "zero") return [0, "auto"]
    let min = Infinity
    let max = -Infinity
    for (const row of chart.data) {
      for (const series of chart.series) {
        if (series.axis !== "rate" || hidden.has(series.key)) continue
        const value = row[series.key]
        if (!Number.isFinite(value)) continue
        if (value < min) min = value
        if (value > max) max = value
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, "auto"]
    const span = max - min
    const pad = Math.max(span * 0.15, rateUnit === "dBm" ? 0.5 : 1)
    const lo = rateUnit === "ms" ? Math.max(0, min - pad) : min - pad
    const hi = max + pad
    return [Number(lo.toFixed(2)), Number(hi.toFixed(2))]
  }, [canToggleScale, scaleMode, chart, hidden, rateUnit])

  const peak = useMemo(() => {
    let best: {
      key: string
      axis: Axis
      unit: string
      timestamp: number
      value: number
    } | null = null
    for (const row of chart.data) {
      for (const series of chart.series) {
        if (hidden.has(series.key)) continue
        const value = row[series.key]
        if (!Number.isFinite(value)) continue
        if (!best || value > best.value)
          best = {
            key: series.key,
            axis: series.axis,
            unit: series.unit,
            timestamp: Number(row.timestamp),
            value,
          }
      }
    }
    return best
  }, [chart, hidden])

  const visibleStats = useMemo(() => {
    if (!stats?.length) return []
    const byId = new Map<string, SeriesStat>()
    for (const stat of stats) byId.set(`${stat.metric}|${stat.series_id}`, stat)
    return chart.series
      .filter((series) => !hidden.has(series.key))
      .map((series) => {
        const stat = byId.get(`${series.metric}|${series.seriesId}`)
        if (!stat) return null
        const transform = (value: number) => {
          const scaled = series.scale ? value * series.scale : value
          return series.invert ? -scaled : scaled
        }
        return {
          key: series.key,
          metric: series.metric,
          label: series.label,
          unit: series.unit,
          direction: series.direction,
          min: transform(stat.min),
          avg: transform(stat.avg),
          max: transform(stat.max),
        }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  }, [stats, chart, hidden])

  const data = useMemo(() => {
    // Drop rows that carry no shown series (e.g. the auxiliary icmp.up sample
    // stamped a few seconds before an OLT/SNMP poll): with connectNulls off
    // they break the line between every pair of real points.
    const rows = chart.data
      .filter((row) =>
        chart.series.some((series) => Number.isFinite(row[series.key]))
      )
      .map((row) => ({ ...row }))
      .sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
    const steps = rows
      .slice(1)
      .map((row, i) => Number(row.timestamp) - Number(rows[i].timestamp))
      .filter((step) => Number.isFinite(step) && step > 0)
      .sort((a, b) => a - b)
    const median = steps[Math.floor(steps.length / 2)] ?? 0
    const gapLimit = Math.max(median * 3, 60_000)
    const inserts = new Map<number, Record<string, number>>()
    for (const series of chart.series) {
      let lastIdx = -1
      for (let i = 0; i < rows.length; i++) {
        if (!Number.isFinite(rows[i][series.key])) continue
        if (lastIdx >= 0) {
          const from = Number(rows[lastIdx].timestamp)
          const to = Number(rows[i].timestamp)
          if (to - from > gapLimit) {
            const mid = (from + to) / 2
            if (!inserts.has(mid)) inserts.set(mid, { timestamp: mid })
          }
        }
        lastIdx = i
      }
    }
    // Always frame the X axis with the queried window. Cropping to the samples
    // that exist would make a chart with missing head/tail look like it covers
    // the whole range; the valueless edge rows leave the gap visibly blank.
    return rows
      .concat([...inserts.values()])
      .concat(
        range
          ? [{ timestamp: range.from }, { timestamp: range.to }].filter(
              (edge) =>
                !rows.some((row) => Number(row.timestamp) === edge.timestamp)
            )
          : []
      )
      .sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
  }, [chart, range])

  return (
    <Card className="min-w-0">
      <CardHeader className="items-center">
        <div className="min-w-0">
          <CardTitle title={name}>{name}</CardTitle>
          <CardDescription className="mt-0.5">
            {subtitle ? `${subtitle} · ` : ""}
            {visibleCount} seri ditampilkan
          </CardDescription>
        </div>
        {canToggleScale && (
          <button
            className="shrink-0 cursor-pointer border border-border bg-card px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-wide text-foreground transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() =>
              setScaleMode((mode) => (mode === "auto" ? "zero" : "auto"))
            }
            title="Beralih antara skala sumbu Y otomatis (fokus fluktuasi) atau mulai dari nol"
            type="button"
          >
            Skala: {scaleMode === "auto" ? "Auto" : "0"}
          </button>
        )}
      </CardHeader>

      <CardContent className="p-0">
        <div className="p-2 sm:p-4">
          <div className="-mx-2 overflow-x-auto px-2 sm:mx-0 sm:px-0">
            <div className="h-[260px] w-full min-w-[520px] sm:h-[320px] sm:min-w-0">
              {!hasData ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
                  <svg
                    aria-hidden="true"
                    className="h-8 w-24"
                    viewBox="0 0 96 32"
                  >
                    <line
                      stroke="var(--destructive)"
                      strokeDasharray="4 4"
                      strokeLinecap="round"
                      strokeWidth={2}
                      x1="2"
                      x2="94"
                      y1="16"
                      y2="16"
                    />
                    <rect
                      fill="var(--destructive)"
                      height="8"
                      stroke="var(--ink)"
                      strokeWidth="1.5"
                      width="8"
                      x="44"
                      y="12"
                    />
                  </svg>
                  {fullyDown ? (
                    <>
                      Perangkat down sepanjang rentang ini
                      <span className="max-w-md text-xs">
                        Tidak ada sampel yang dikirim. Nilai 0 tidak digambar
                        agar tidak terbaca sebagai link idle.
                      </span>
                    </>
                  ) : startsAt !== undefined ? (
                    <>
                      Perangkat baru ditambahkan
                      <span className="max-w-md text-xs">
                        Belum ada riwayat sebelum {formatDateTime(startsAt)}.
                        Sebelum waktu tersebut belum ada data yang dikumpulkan.
                      </span>
                    </>
                  ) : (
                    "Tidak ada data"
                  )}
                </div>
              ) : (
                <ResponsiveContainer height="100%" width="100%">
                  <ComposedChart
                    data={data}
                    margin={{ top: 34, right: 16, left: 0, bottom: 4 }}
                  >
                    <defs>
                      {chart.series.map((series) => {
                        const color = seriesColor(series.metric, series.direction)
                        return (
                          <linearGradient
                            id={`${chartId}-${series.key}`}
                            key={series.key}
                            x1="0"
                            x2="0"
                            y1="0"
                            y2="1"
                          >
                            <stop offset="0%" stopColor={color} stopOpacity={0.18} />
                            <stop offset="100%" stopColor={color} stopOpacity={0.01} />
                          </linearGradient>
                        )
                      })}
                    </defs>

                    <CartesianGrid
                      stroke="var(--ink)"
                      strokeDasharray="3 6"
                      strokeOpacity={0.11}
                      vertical
                    />

                    {newSpan && (
                      <ReferenceArea
                        fill={newFill}
                        ifOverflow="hidden"
                        key="not-collected"
                        stroke="var(--muted-foreground)"
                        strokeOpacity={0.35}
                        x1={newSpan.from}
                        x2={newSpan.to}
                        yAxisId="rate"
                      >
                        <Label
                          fill="var(--muted-foreground)"
                          fontSize={10}
                          position="insideTop"
                          value="belum ada data"
                        />
                      </ReferenceArea>
                    )}

                    {gaps.map((span) => (
                      <ReferenceArea
                        fill={newFill}
                        ifOverflow="hidden"
                        key={`gap-${span.from}`}
                        stroke="var(--muted-foreground)"
                        strokeDasharray="3 4"
                        strokeOpacity={0.35}
                        x1={span.from}
                        x2={span.to}
                        yAxisId="rate"
                      >
                        <Label
                          fill="var(--muted-foreground)"
                          fontSize={10}
                          position="insideTop"
                          value="tidak dipoll"
                        />
                      </ReferenceArea>
                    ))}

                    {down?.map((span) => (
                      <ReferenceArea
                        fill={outageFill}
                        ifOverflow="hidden"
                        key={`down-${span.from}`}
                        stroke="var(--destructive)"
                        strokeOpacity={0.4}
                        x1={span.from}
                        x2={span.to}
                        yAxisId="rate"
                      />
                    ))}

                    <XAxis
                      axisLine={{ stroke: "var(--ink)", strokeWidth: 1.5 }}
                      dataKey="timestamp"
                      domain={["dataMin", "dataMax"]}
                      minTickGap={24}
                      tick={tickStyle}
                      tickFormatter={formatTick}
                      tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.4 }}
                      tickSize={4}
                      type="number"
                    />
                    <YAxis
                      axisLine={{ stroke: "var(--ink)", strokeWidth: 1.5 }}
                      domain={rateDomain}
                      tick={tickStyle}
                      tickCount={5}
                      tickFormatter={(value) =>
                        rateUnit === "dBm"
                          ? formatValue(-Number(value))
                          : tickValue(Number(value))
                      }
                      tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.4 }}
                      tickSize={4}
                      width={58}
                      yAxisId="rate"
                    />
                    {hasCount && (
                      <YAxis
                        axisLine={{ stroke: "var(--ink)", strokeWidth: 1.5 }}
                        domain={[0, "auto"]}
                        orientation="right"
                        tick={tickStyle}
                        tickCount={5}
                        tickFormatter={(value) =>
                          formatValue(Number(value), rateUnit)
                        }
                        tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.4 }}
                        tickSize={4}
                        width={48}
                        yAxisId="count"
                      />
                    )}
                    <Tooltip
                      content={
                        <ChartTooltip
                          formatLabel={formatTooltipTime}
                          units={units}
                        />
                      }
                      cursor={{
                        stroke: "var(--ink)",
                        strokeDasharray: "4 4",
                        strokeOpacity: 0.65,
                        strokeWidth: 1.5,
                      }}
                      filterNull={false}
                      isAnimationActive={false}
                      shared
                      trigger={hover ? "hover" : "click"}
                      wrapperStyle={{ outline: "none", zIndex: 20 }}
                    />

                    {showArea &&
                      chart.series.map((series) =>
                        hidden.has(series.key) ? null : (
                          <Area
                            activeDot={false}
                            baseValue="dataMin"
                            connectNulls={false}
                            dataKey={series.key}
                            dot={false}
                            fill={`url(#${chartId}-${series.key})`}
                            isAnimationActive={false}
                            key={`area-${series.key}`}
                            legendType="none"
                            stroke="none"
                            tooltipType="none"
                            type="monotone"
                            yAxisId={series.axis}
                          />
                        )
                      )}

                    {chart.series.map((series, index) => {
                      const color = seriesColor(series.metric, series.direction)
                      return (
                        <Line
                          activeDot={{
                            fill: color,
                            r: 4.5,
                            stroke: "var(--card)",
                            strokeWidth: 2,
                          }}
                          animationBegin={Math.min(index * 45, 320)}
                          animationDuration={700}
                          animationEasing="cubic-bezier(0.16,1,0.3,1)"
                          connectNulls={false}
                          dataKey={series.key}
                          dot={false}
                          hide={hidden.has(series.key)}
                          key={series.key}
                          name={series.label}
                          stroke={color}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          type="monotone"
                          yAxisId={series.axis}
                        />
                      )
                    })}

                    {peak && !hidden.has(peak.key) && (
                      <ReferenceDot
                        fill="var(--primary)"
                        ifOverflow="extendDomain"
                        r={4}
                        shape={(props) => (
                          <rect
                            fill="var(--card)"
                            height={8}
                            stroke="var(--ink)"
                            strokeWidth={2}
                            width={8}
                            x={(props.cx ?? 0) - 4}
                            y={(props.cy ?? 0) - 4}
                          />
                        )}
                        x={peak.timestamp}
                        y={peak.value}
                        yAxisId={peak.axis}
                      >
                        <Label
                          background={{
                            fill: "var(--card)",
                            padding: { x: 5, y: 2 },
                            stroke: "var(--border)",
                            strokeWidth: 1,
                          }}
                          offset={14}
                          position="top"
                          style={{
                            fill: "var(--foreground)",
                            fontFamily: "var(--font-mono)",
                            fontSize: 10,
                            fontWeight: 700,
                            textAnchor: peakAnchor(first, last, peak.timestamp),
                          }}
                          value={`Max ${
                            peak.unit === "dBm"
                              ? `${(-peak.value).toFixed(2)} dBm`
                              : formatWithUnit(peak.value, peak.unit)
                          }`}
                        />
                      </ReferenceDot>
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {(chart.series.length > 1 ||
          visibleStats.length > 0 ||
          unitList.length > 0) && (
          <div className="border-t-2 border-border bg-muted/40 px-3 py-2.5 sm:px-4">
            {unitList.length > 0 && (
              <p className="mb-2 flex flex-wrap items-center gap-1.5 font-mono text-xs">
                <span className="inline-flex min-h-5 items-center border border-border bg-background px-1.5 text-[10px] font-bold uppercase text-muted-foreground">
                  Satuan
                </span>
                <span className="font-semibold text-foreground">
                  {unitList.join(" · ")}
                </span>
              </p>
            )}

            {chart.series.length > 1 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {chart.series.map((series) => {
                  const color = seriesColor(series.metric, series.direction)
                  const off = hidden.has(series.key)
                  return (
                    <button
                      aria-pressed={!off}
                      className={`inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 px-1 font-mono text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                        off
                          ? "text-muted-foreground hover:bg-muted"
                          : "font-semibold text-foreground hover:bg-muted"
                      }`}
                      key={series.key}
                      onClick={() => toggle(series.key)}
                      title={series.label}
                      type="button"
                    >
                      <span
                        aria-hidden="true"
                        className={`grid size-4 shrink-0 place-items-center border-2 ${
                          off
                            ? "border-border/70 bg-background"
                            : "border-primary bg-primary text-primary-foreground"
                        }`}
                      >
                        {!off && (
                          <svg className="size-3" viewBox="0 0 16 16" fill="none">
                            <path
                              d="M3.5 8.5l3 3 6-7"
                              stroke="currentColor"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2.5}
                            />
                          </svg>
                        )}
                      </span>
                      <SeriesSwatch color={color} muted={off} />
                      <span className={`truncate ${off ? "line-through" : ""}`}>
                        {series.label}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {visibleStats.length > 0 && (
              <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-4 border-t border-border/50 pt-2 font-mono text-xs">
                <div className="contents">
                  <span aria-hidden="true" />
                  <span className="text-right text-[10px] font-bold uppercase text-muted-foreground">
                    Min
                  </span>
                  <span className="text-right text-[10px] font-bold uppercase text-muted-foreground">
                    Avg
                  </span>
                  <span className="text-right text-[10px] font-bold uppercase text-muted-foreground">
                    Max
                  </span>
                </div>
                {visibleStats.map((stat) => (
                  <div className="contents" key={stat.key}>
                    <dt className="flex min-w-0 items-center gap-2 py-0.5">
                      <SeriesSwatch
                        color={seriesColor(stat.metric, stat.direction)}
                        muted={false}
                      />
                      <span className="truncate text-muted-foreground">
                        {stat.label}
                      </span>
                    </dt>
                    <dd className="text-right tabular-nums">
                      {formatWithUnit(stat.min, stat.unit)}
                    </dd>
                    <dd className="text-right tabular-nums">
                      {formatWithUnit(stat.avg, stat.unit)}
                    </dd>
                    <dd className="text-right font-semibold tabular-nums">
                      {formatWithUnit(stat.max, stat.unit)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {chart.series.length > 1 && (
              <div className="mt-2 flex justify-end gap-3 text-xs">
                <button
                  className="min-h-7 cursor-pointer py-1 font-mono font-bold text-foreground underline decoration-2 underline-offset-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onClick={() => setHidden(new Set())}
                  type="button"
                >
                  Tampilkan semua
                </button>
                <button
                  className="min-h-7 cursor-pointer py-1 font-mono font-bold text-foreground underline decoration-2 underline-offset-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onClick={() =>
                    setHidden(new Set(chart.series.map((series) => series.key)))
                  }
                  type="button"
                >
                  Sembunyikan semua
                </button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
