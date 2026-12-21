"use client"

import { useMemo, useState } from "react"

import { type SeriesStat } from "@/lib/api"
import {
  CartesianGrid,
  Label,
  Line,
  LineChart,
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
} from "./chart-utils"
import { type Axis, type Chart, type DownSpan } from "./chart-types"

// Outage bands are hatched diagonal ink over a weak red wash, not a flat tint:
// the texture reads as "struck out" instead of another translucent data layer,
// and unlike a solid wash it still reads on the card's muted header band.
const outageFill = {
  color: "color-mix(in oklab, var(--destructive) 12%, transparent)",
  definition: pattern({
    ...patterns.diagonal,
    color: "var(--destructive)",
    opacity: 0.35,
  }),
}

// Grey hatch for the stretch of the range that predates the device. Deliberately
// not the outage pattern: "belum ditambahkan" and "mati" must never look alike.
const newFill = {
  color: "color-mix(in oklab, var(--muted-foreground) 10%, transparent)",
  definition: pattern({
    ...patterns.diagonal,
    color: "var(--muted-foreground)",
    opacity: 0.25,
  }),
}

// The legend swatch is a piece of the line itself: square caps, ink outline.
function SeriesSwatch({ color, muted }: { color: string; muted: boolean }) {
  return (
    <svg aria-hidden="true" className="h-2 w-5 shrink-0" viewBox="0 0 20 8">
      <rect
        fill={muted ? "var(--muted-foreground)" : color}
        height="6"
        stroke="var(--ink)"
        strokeWidth="2"
        width="18"
        x="1"
        y="1"
      />
    </svg>
  )
}

// peakAnchor keeps the "Max" callout inside the plot: text near the right edge
// anchors end, near the left edge anchors start, otherwise centered. Combined
// with the taller top margin, the label no longer overflows the chart frame.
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
  // Lines for related metrics sit almost on top of each other, so let anyone
  // tab or tap a legend entry to hide the rest and read one series at a time.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())

  const toggle = (key: string) => {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // Spans longer than a day need the date on the axis; the time-only label
  // made a 30d chart look like a single day.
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
  // Every sample in the range is an outage: say so instead of "Tidak ada data",
  // which reads as "this metric was never collected". chart.data still holds the
  // icmp.up timestamps even though that series is filtered out of `keep`, so
  // its own bounds are the observed span and one band must cover all of it.
  // Do not use `first`/`last`: those include the range padding added below.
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
  // A device added mid-range has no history to its left. Drawing it as blank
  // plot is indistinguishable from "no data was ever collected", so the early
  // stretch is banded and labelled with the creation time. `range` must span
  // the whole query, otherwise the axis shrinks to the samples that exist and
  // the message lands on a chart that already looks complete.
  const startsAt =
    notBefore !== undefined && range !== undefined && notBefore > range.from
      ? Math.min(notBefore, range.to)
      : undefined
  const newSpan =
    startsAt !== undefined && range
      ? { from: range.from, to: startsAt }
      : undefined
  const rateUnit =
    chart.series.find((series) => series.axis === "rate" && series.unit)
      ?.unit ?? ""
  // Uptime ticks are seconds since boot; on an axis only days/hours fit.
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
  const units = Object.fromEntries(
    chart.series.map((series) => [series.key, series.unit])
  )
  // Axis units live in the legend footer, not on the axes: a rotated label at
  // the plot edge was clipped or shrunk below legibility. One entry per unit,
  // so a traffic+error chart reads "bps · /s".
  const unitList = [...new Set(chart.series.map((series) => series.unit))].filter(
    // Uptime reads as "64 hari 4 jam" on its own; a "Satuan s" pill above it
    // only says the number is huge.
    (unit) => Boolean(unit) && unit !== "s"
  )

  // Highest visible sample, so the chart can pin a PRTG-style "Max" callout on
  // the peak instead of leaving the reader to eyeball it.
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

  // Per-series min/avg/max come straight from the backend aggregate, matched to
  // each plotted line by seriesId. Only visible series show, so the row tracks
  // the legend toggles. The template's transform is undone the same way
  // makeChart applied it, so the stats row reads in real-world units.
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

  // A missing sample span is an outage, not a trend. Insert a null row at each
  // hole's midpoint so the line simply stops at the gap edges instead of
  // drawing one long diagonal across it that looks like real traffic.
  const data = useMemo(() => {
    const rows = chart.data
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
    return rows
      .concat([...inserts.values()])
      // Frame the axis with the queried window when the device was added inside
      // it: cropping to the samples would hide how much of the range is missing.
      // Only for that case — an ordinary chart keeps its sample-derived domain.
      .concat(
        range && startsAt !== undefined
          ? [{ timestamp: range.from }, { timestamp: range.to }].filter(
              (edge) =>
                !rows.some((row) => Number(row.timestamp) === edge.timestamp)
            )
          : []
      )
      .sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
  }, [chart, range, startsAt])

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle title={name}>{name}</CardTitle>
        <CardDescription>
          {subtitle ? `${subtitle} · ` : ""}
          {chart.series.length - hidden.size} Data Ditampilkan
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <div className="p-2 sm:p-4">
          {/* Phones get a pan instead of a squeeze: 260px tall is fine, but at
              ~330px wide the axis labels and a 12-interface series set collapse
              into noise. Below sm the plot keeps a readable minimum width and
              the wrapper scrolls sideways; it never affects tablet/desktop. */}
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
                    strokeWidth="2"
                    width="8"
                    x="44"
                    y="12"
                  />
                </svg>
                {fullyDown ? (
                  <>
                    Perangkat down sepanjang rentang ini
                    <span className="text-xs">
                      Tidak ada sampel yang dikirim — nilai 0 tidak digambar
                      karena akan terbaca sebagai link idle.
                    </span>
                  </>
                ) : startsAt !== undefined ? (
                  <>
                    Perangkat baru ditambahkan
                    <span className="text-xs">
                      Belum ada riwayat sebelum {formatDateTime(startsAt)} —
                      sebelum itu belum ada data yang dikumpulkan.
                    </span>
                  </>
                ) : (
                  "Tidak ada data"
                )}
              </div>
            ) : (
              <ResponsiveContainer height="100%" width="100%">
                <LineChart
                  data={data}
                  margin={{ top: 34, right: 16, left: 0, bottom: 4 }}
                >
                  {/* Paper grid: dashed ink instead of a smooth hairline, so
                      the plot reads as graph paper under flat neon lines. */}
                  <CartesianGrid
                    stroke="var(--ink)"
                    strokeDasharray="3 6"
                    strokeOpacity={0.16}
                    vertical
                  />
                  {/* Stretch of the range that predates the device: grey hatch,
                      labelled at the boundary. Red outage band sits on top of
                      it, so an outage right after adding still reads red. */}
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
                  {/* Outage bands sit under the lines: a shaded span reads as
                      "device did not answer" at a glance, where a zero line
                      would read as real traffic. Top of the plot so the band
                      never hides a series behind it. */}
                  {down?.map((span) => (
                    <ReferenceArea
                      fill={outageFill}
                      key={`down-${span.from}`}
                      ifOverflow="hidden"
                      stroke="var(--destructive)"
                      strokeOpacity={0.4}
                      x1={span.from}
                      x2={span.to}
                      yAxisId="rate"
                    />
                  ))}
                  <XAxis
                    axisLine={{ stroke: "var(--ink)", strokeWidth: 2 }}
                    dataKey="timestamp"
                    domain={["dataMin", "dataMax"]}
                    minTickGap={24}
                    tick={tickStyle}
                    tickFormatter={formatTick}
                    tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.5 }}
                    tickSize={4}
                    type="number"
                  />
                  <YAxis
                    axisLine={{ stroke: "var(--ink)", strokeWidth: 2 }}
                    domain={[0, "auto"]}
                    tick={tickStyle}
                    tickCount={5}
                    tickFormatter={(value) =>
                      rateUnit === "dBm"
                        ? formatValue(-Number(value))
                        : tickValue(Number(value))
                    }
                    tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.5 }}
                    tickSize={4}
                    width={56}
                    yAxisId="rate"
                  />
                  {hasCount && (
                    <YAxis
                      axisLine={{ stroke: "var(--ink)", strokeWidth: 2 }}
                      domain={[0, "auto"]}
                      orientation="right"
                      tick={tickStyle}
                      tickCount={5}
                      tickFormatter={(value) =>
                        formatValue(Number(value), rateUnit)
                      }
                      tickLine={{ stroke: "var(--ink)", strokeOpacity: 0.5 }}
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
                      strokeWidth: 2,
                    }}
                    filterNull={false}
                    isAnimationActive={false}
                    shared
                    trigger={hover ? "hover" : "click"}
                    wrapperStyle={{ outline: "none", zIndex: 20 }}
                  />
                  {chart.series.map((series, index) => {
                    const color = seriesColor(series.metric, series.direction)
                    return (
                      <Line
                        // A square handle with an ink outline, the same shape
                        // language as the checkbox and status pills.
                        activeDot={{
                          fill: color,
                          r: 5,
                          stroke: "var(--ink)",
                          strokeWidth: 2,
                          symbol: "square",
                        }}
                        // Entrance: staggered 45ms per series (capped) with the
                        // same decelerate curve as the bar-grow token, so every
                        // chart in the grid shares one motion rhythm. Leaving
                        // isAnimationActive unset keeps recharts' "auto" mode,
                        // which disables the animation under reduced motion.
                        animationBegin={Math.min(index * 45, 360)}
                        animationDuration={900}
                        animationEasing="cubic-bezier(0.16,1,0.3,1)"
                        connectNulls={false}
                        dataKey={series.key}
                        dot={false}
                        hide={hidden.has(series.key)}
                        key={series.key}
                        name={series.label}
                        stroke={color}
                        strokeLinecap="square"
                        strokeLinejoin="miter"
                        strokeWidth={3}
                        type="linear"
                        yAxisId={series.axis}
                      />
                    )
                  })}
                  {peak && !hidden.has(peak.key) && (
                    <ReferenceDot
                      fill="var(--primary)"
                      ifOverflow="extendDomain"
                      r={4}
                      // Peak marker in the ink frame language: flat primary
                      // square, heavy ink outline, no soft halo.
                      shape={(props) => (
                        <rect
                          fill="var(--primary)"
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
                        // The callout is a sticker: mono, bold, on a solid
                        // primary chip so it reads over grid and lines alike.
                        background={{
                          fill: "var(--primary)",
                          padding: { x: 4, y: 2 },
                          stroke: "var(--ink)",
                          strokeWidth: 1,
                        }}
                        offset={16}
                        position="top"
                        style={{
                          fill: "var(--primary-foreground)",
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
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
          </div>
        </div>
        {(chart.series.length > 1 ||
          visibleStats.length > 0 ||
          unitList.length > 0) && (
          <div className="border-t-2 border-border bg-muted/50 px-3 py-2.5 sm:px-4">
            {unitList.length > 0 && (
              <p className="mb-2 flex flex-wrap items-center gap-1.5 font-mono text-xs">
                <span className="inline-flex min-h-6 items-center border-2 border-border bg-primary px-2 font-bold text-primary-foreground">
                  Satuan
                </span>
                <span className="font-semibold">{unitList.join(" · ")}</span>
              </p>
            )}
            {chart.series.length > 1 && (
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {chart.series.map((series) => {
                const color = seriesColor(series.metric, series.direction)
                const off = hidden.has(series.key)
                return (
                  <button
                    aria-pressed={!off}
                    className={`inline-flex min-h-8 max-w-full items-center gap-1.5 px-1 font-mono text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${off ? "text-muted-foreground hover:bg-muted" : "font-semibold hover:bg-muted"}`}
                    key={series.key}
                    onClick={() => toggle(series.key)}
                    title={series.label}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className={`grid size-4 shrink-0 place-items-center border-2 ${off ? "border-border bg-background" : "border-border bg-primary text-primary-foreground"}`}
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
              <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-4 border-t-2 border-border pt-2 text-xs">
                <div className="contents">
                  <span aria-hidden="true" />
                  <span className="text-right font-medium text-muted-foreground">
                    Min
                  </span>
                  <span className="text-right font-medium text-muted-foreground">
                    Avg
                  </span>
                  <span className="text-right font-medium text-muted-foreground">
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
                    <dd className="text-right tabular-nums">
                      {formatWithUnit(stat.max, stat.unit)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {chart.series.length > 1 && (
            <div className="mt-2 flex justify-end gap-3 text-xs">
              <button
                className="min-h-6 py-1 font-mono font-bold text-foreground underline decoration-2 underline-offset-2 hover:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onClick={() => setHidden(new Set())}
                type="button"
              >
                Tampilkan semua
              </button>
              <button
                className="min-h-6 py-1 font-mono font-bold text-foreground underline decoration-2 underline-offset-2 hover:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
