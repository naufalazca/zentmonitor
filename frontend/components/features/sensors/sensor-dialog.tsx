"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { CalendarClock, FileDown } from "lucide-react"

import {
  downloadTrafficPdf,
  fetchMetrics,
  type Metric,
  type SeriesStat,
} from "@/lib/api"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

import { ChartGrid } from "./chart-grid"
import { defaultResolver, type ChartSpec } from "./chart-types"
import { type MetricResolver } from "./views/resolver"
import { downSpans, formatWithUnit, makeChart } from "./chart-utils"
import { nowLocalInput, toLocalInput } from "@/lib/datetime"
import { MetricRangeControls, RANGE_OPTIONS } from "./metric-range-controls"
import { StatCard } from "./card"
import { type Sensor } from "./sensor-types"

type StateLine = {
  label: string
  // ok undefined = a plain current value (link speed), not a pass/fail state.
  ok?: boolean
  text: string
  hint: string
}

type Loaded = {
  key: string
  specs: ChartSpec[]
  stats: SeriesStat[]
  states: StateLine[]
  points: Metric[]
  bucketSeconds?: number
  error: string | null
}

function sinceLabel(ms: number) {
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60000))
  if (minutes < 60) return `${minutes} menit lalu`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} jam lalu`
  return `${Math.round(hours / 24)} hari lalu`
}

// SensorDialog is the second half of the PRTG idea: history only exists after
// a sensor is picked. The dialog owns its own fetch and range so the page can
// stay on a single live window; the page pauses polling while it is open.
// The sensor is passed by value from the live grid, so metric and seriesId
// pin the graph to this line even though the page's points keep refreshing.
export function SensorDialog({
  sensor,
  targetId,
  createdAt,
  onClose,
  resolver = defaultResolver,
}: {
  sensor: Sensor | null
  targetId: string
  // targets.created_at. The fetch window is anchored to now(), so a device added
  // two hours ago inside a 24 h range has 22 h of nothing; the chart needs the
  // creation time to say why.
  createdAt?: string
  onClose: () => void
  resolver?: MetricResolver
}) {
  // A catalog tile (ts "") means the device reported nothing in the live window,
  // so its history is almost certainly an outage older than an hour: open on the
  // widest range instead of the one-hour default that would show only a gap.
  // graph.tsx remounts this dialog per sensor, so the initial value is enough.
  const [rangeMs, setRangeMs] = useState<number>(
    sensor && !sensor.ts
      ? RANGE_OPTIONS[RANGE_OPTIONS.length - 1].value
      : RANGE_OPTIONS[0].value
  )
  // One state keyed by the request identity: loading is simply "the stored
  // result is for a different sensor/range", so the effect never sets state
  // synchronously and a rapid range click cannot show stale data as current.
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const requestId = useRef(0)

  // Only trend lines get a chart. State flags and link speed are not trends: a
  // 0/1 step chart says less than "98% up, last changed 2 h ago", and link
  // speed is a current value. Trend-only also keeps a traffic tile to its two
  // octet channels (speed/status resolve to other kinds). A dialog left open
  // across HMR still resolves through the same views.
  const sensorLines = sensor?.series ?? []
  // Chartable = anything that has a history worth plotting: trends plus the
  // numeric scalars/volumes (uptime, ONU counts). Only states, link flags and
  // hidden housekeeping are excluded.
  const chartable = (metric: string) => {
    const kind = resolver.resolve(metric).kind
    return (
      kind === "trend" ||
      kind === "scalar" ||
      kind === "volume" ||
      kind === "capacity"
    )
  }
  const lines = sensorLines.filter((line) => chartable(line.metric))
  const stateSourceLines = sensorLines.filter((line) => {
    const kind = resolver.resolve(line.metric).kind
    return kind === "state" || kind === "link"
  })
  // A reachability line is any state metric filed under availability, not a
  // literal metric name.
  const isReachability = (line: { metric: string }) => {
    const view = resolver.resolve(line.metric)
    return view.kind === "state" && view.section === "availability"
  }
  // Identity of the sensor's lines, stable across the page's polling renders.
  const sensorKey = sensorLines
    .map((line) => `${line.metric}|${line.seriesId}`)
    .join(",")
  const requestKey = `${sensorKey}|${rangeMs}`

  useEffect(() => {
    if (!sensor || !targetId) return
    const key = `${sensorKey}|${rangeMs}`
    const id = ++requestId.current
    const now = new Date()
    // An offline device's newest sample can predate the whole requested range;
    // anchor the window on it then, so opening the row still shows its last
    // readings instead of an empty chart.
    const newest = sensor.ts ? Date.parse(sensor.ts) : NaN
    const to =
      Number.isFinite(newest) && now.getTime() - newest > rangeMs
        ? new Date(newest)
        : now
    const fail = (message: string) => {
      if (id === requestId.current)
        setLoaded({
          key,
          specs: [],
          states: [],
          stats: [],
          points: [],
          error: message,
        })
    }
    // The outage source ("icmp.up") rides along in the same request: it is a
    // few ms of server work and the only honest source for "the device was down
    // here" (every other metric is simply absent during an outage). The literal
    // name is kept only for this fetch and the downSpans below, never for label
    // logic. Any availability state metric in this sensor is wanted too.
    const wanted = new Set([
      ...sensorLines.map((line) => line.metric),
      ...sensorLines.filter(isReachability).map((line) => line.metric),
      "icmp.up",
    ])
    fetchMetrics({
      targetId,
      metric: [...wanted],
      from: new Date(to.getTime() - rangeMs).toISOString(),
      to: to.toISOString(),
    })
      .then((result) => {
        if (id !== requestId.current) return
        // Non-trend sensors (state flags, link speed): summarize the range as
        // cards, not a 0/1 or flat step plot.
        const stateLines = stateSourceLines
          .map((line) => {
            const view = resolver.resolve(line.metric)
            const samples = result.points
              .filter((point) => point.metric === line.metric)
              .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
            if (!samples.length) return null
            const latest = samples[samples.length - 1]
            const reachability = isReachability(line)
            const label = reachability
              ? "Reachability"
              : latest.display || samples[0].display || line.metric
            if (view.kind === "link" && view.unit === "bps") {
              const text = formatWithUnit(latest.value, "bps")
              const seen = samples
                .map((point) => point.value)
                .filter((value, index, all) => all.indexOf(value) === index)
              return {
                label,
                text,
                hint:
                  seen.length > 1 ? `${seen.length} nilai berbeda` : "Stabil",
              }
            }
            const okAt = (point: (typeof samples)[number]) =>
              point.display_value
                ? point.display_value === "OK" || point.display_value === "Up"
                : point.value === 1
            const ok = okAt(latest)
            const good = samples.filter(okAt).length
            let lastChange: number | undefined
            for (let i = samples.length - 1; i > 0; i--)
              if (okAt(samples[i]) !== okAt(samples[i - 1])) {
                lastChange = Date.parse(samples[i].ts)
                break
              }
            const upPct = (good / samples.length) * 100
            return {
              label,
              ok,
              text: reachability
                ? ok
                  ? "Online"
                  : "Offline"
                : ok
                  ? "OK"
                  : "Gangguan",
              hint: lastChange
                ? `Aktif ${upPct.toFixed(1)}% · berubah ${sinceLabel(lastChange)}`
                : `Aktif ${upPct.toFixed(1)}% sepanjang rentang`,
            }
          })
          .filter((line) => line !== null) as StateLine[]
        if (sensorLines.length > 0 && !lines.length) {
          setLoaded({
            key,
            specs: [],
            states: stateLines,
            stats: result.stats,
            points: result.points,
            bucketSeconds: result.bucketSeconds,
            error: null,
          })
          return
        }
        const chart = makeChart(result.points, resolver)
        // A long-lived series can be served under one identity per label set;
        // keep only this tile's trending lines.
        const series = chart.series.filter((item) =>
          lines.some(
            (line) =>
              line.metric === item.metric &&
              (line.seriesId === "" || line.seriesId === item.seriesId)
          )
        )
        // Fallback only when nothing matched: the same metric is polled for
        // every interface, so appending "all lines of this metric" whenever a
        // match exists would chart the whole device instead of this sensor.
        const kept = series.length
          ? series
          : chart.series.filter((item) =>
              lines.some((line) => line.metric === item.metric)
            )
        for (const item of kept)
          if (sensor.strip)
            item.label = item.label.replace(` · ${sensor.strip}`, "")
        // The sensor itself has no row in the range (typical for a device that
        // went down before the window opened): chart its reachability line
        // instead of a blank "no data" panel, so the outage is still visible
        // and its duration readable.
        const fallback =
          !kept.length &&
          !(sensor.series[0] && isReachability(sensor.series[0]))
        const shown = fallback
          ? chart.series.filter((item) =>
              isReachability({ metric: item.metric })
            )
          : kept
        const baseName = fallback
          ? `${sensor.label} · Reachability`
          : sensor.section
            ? `${sensor.label} · ${sensor.section}`
            : sensor.label
        // A merged sensor (Ping) carries lines in different units, so each unit
        // gets its own chart instead of one axis mixing ms and %.
        const units = [...new Set(shown.map((item) => item.unit))]
        const created = createdAt ? Date.parse(createdAt) : NaN
        const charts = units.map((unit) => ({
          name: units.length > 1 ? `${baseName} · ${unit}` : baseName,
          chart: {
            data: chart.data,
            series: shown.filter((item) => item.unit === unit),
          },
          down: downSpans(result.points, to.getTime()),
          range: { from: to.getTime() - rangeMs, to: to.getTime() },
          notBefore: Number.isFinite(created) ? created : undefined,
        }))
        setLoaded({
          key,
          specs: shown.length ? charts : [],
          states: stateLines,
          stats: result.stats,
          points: result.points,
          bucketSeconds: result.bucketSeconds,
          error: null,
        })
      })
      .catch((reason: unknown) => {
        fail(
          reason instanceof TypeError
            ? "Tidak dapat terhubung ke server. Periksa koneksi Anda."
            : reason instanceof Error
              ? reason.message
              : "Tidak dapat memuat grafik."
        )
      })
    // sensor is pinned by metric/seriesId; depending on the object would refetch
    // on every poll that recreates the live grid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensorKey, rangeMs, targetId])

  // Anything not matching the current request key is still loading for it.
  const current = loaded?.key === requestKey ? loaded : null
  const loading = current === null
  const charts = useMemo(() => current?.specs ?? [], [current])

  // A traffic sensor's lines carry the ifIndex in seriesId, so the export can
  // hand the PDF exactly the interfaces this dialog is charting. Only traffic
  // lines qualify: exporting traffic from an optical/temperature dialog would
  // report the wrong thing (old rule: ifIn/ifOutOctets only).
  const trafficInterfaces = useMemo(
    () => [
      ...new Set(
        (sensor?.series ?? [])
          .filter((line) => {
            const view = resolver.resolve(line.metric)
            return view.kind === "trend" && view.category === "traffic"
          })
          .map((line) => line.seriesId)
          .filter(Boolean)
      ),
    ],
    [sensor, resolver]
  )
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  // Custom export window, independent of the chart's preset range: the report
  // is for a billing/ops period, so it needs explicit start and end times, not
  // "now minus N". Defaults follow the chart's window so flipping the toggle
  // on never surprises.
  const [customRange, setCustomRange] = useState(false)
  const [exportFrom, setExportFrom] = useState(() =>
    toLocalInput(new Date().toISOString())
  )
  const [exportTo, setExportTo] = useState(() => nowLocalInput())

  const exportTraffic = async () => {
    setExporting(true)
    setExportError(null)
    const to = new Date()
    const fromISO = customRange
      ? new Date(exportFrom).toISOString()
      : new Date(to.getTime() - rangeMs).toISOString()
    const toISO = customRange
      ? new Date(exportTo).toISOString()
      : to.toISOString()
    try {
      await downloadTrafficPdf({
        targetId,
        from: fromISO,
        to: toISO,
        interfaces: trafficInterfaces,
      })
    } catch (reason) {
      setExportError(
        reason instanceof TypeError
          ? "Tidak dapat terhubung ke server. Periksa koneksi Anda."
          : reason instanceof Error
            ? reason.message
            : "Tidak dapat membuat laporan."
      )
    } finally {
      setExporting(false)
    }
  }

  return (
    <Dialog open={sensor !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="text-lg tracking-tight">
            {sensor
              ? sensor.section
                ? `${sensor.label} · ${sensor.section}`
                : sensor.label
              : "Grafik sensor"}
          </DialogTitle>
          <DialogDescription>
            Nilai saat ini {sensor?.spokenText ?? "-"}. Pilih rentang untuk
            melihat riwayat.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <MetricRangeControls
            idPrefix="sensor-dialog"
            intervalSeconds={current?.bucketSeconds}
            onRangeChange={setRangeMs}
            rangeMs={rangeMs}
          />
          {trafficInterfaces.length > 0 && (
            <Button
              className="min-h-11"
              disabled={exporting || loading || !targetId}
              onClick={() => void exportTraffic()}
              variant="outline"
            >
              <FileDown aria-hidden="true" />
              {exporting ? "Membuat PDF…" : "Export trafik"}
            </Button>
          )}
        </div>
        {trafficInterfaces.length > 0 && (
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs font-semibold text-muted-foreground">
            <Checkbox
              checked={customRange}
              onCheckedChange={(next) => {
                const on = next === true
                setCustomRange(on)
                // Re-seed each open so the defaults track the current clock
                // instead of the moment the dialog first mounted.
                if (on) {
                  setExportFrom(
                    toLocalInput(new Date(Date.now() - rangeMs).toISOString())
                  )
                  setExportTo(nowLocalInput())
                }
              }}
            />
            <CalendarClock aria-hidden="true" className="size-3.5" />
            Rentang kustom untuk PDF
          </label>
        )}
        {trafficInterfaces.length > 0 && customRange && (
          <div className="flex flex-wrap items-end gap-3 border-2 border-border bg-card p-3 shadow-brutal-sm">
            <label className="block text-[11px] text-muted-foreground">
              Mulai
              <Input
                className="mt-1 h-8"
                type="datetime-local"
                value={exportFrom}
                onChange={(event) => setExportFrom(event.target.value)}
              />
            </label>
            <label className="block text-[11px] text-muted-foreground">
              Selesai
              <Input
                className="mt-1 h-8"
                min={exportFrom}
                type="datetime-local"
                value={exportTo}
                onChange={(event) => setExportTo(event.target.value)}
              />
            </label>
          </div>
        )}
        {exportError && <Alert variant="destructive">{exportError}</Alert>}
        {loading ? (
          <div
            aria-busy="true"
            className="h-[320px] animate-pulse border-2 border-border bg-card"
          >
            <span className="sr-only">Memuat grafik…</span>
          </div>
        ) : current?.error ? (
          <Alert variant="destructive">{current.error}</Alert>
        ) : (
          <div className="space-y-4">
            {current?.states.length ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {current.states.map((state, index) => (
                  <StatCard
                    key={`${state.label}-${index}`}
                    label={state.label}
                    status={
                      state.ok === undefined
                        ? undefined
                        : state.ok
                          ? "success"
                          : "destructive"
                    }
                    value={state.text}
                    hint={state.hint}
                  />
                ))}
              </div>
            ) : null}
            {charts.length ? (
              sensor?.key === "merged|ping" ? (
                <PingContent
                  points={current.points}
                  charts={charts}
                  stats={current.stats}
                />
              ) : (
                <ChartGrid
                  charts={charts}
                  stats={current.stats}
                  className="xl:grid-cols-1"
                />
              )
            ) : !current?.states.length ? (
              <p className="text-sm text-muted-foreground">
                Tidak ada data untuk sensor ini pada rentang yang dipilih.
              </p>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function pingLatest(points: Metric[], metric: string): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].metric === metric && Number.isFinite(points[i].value))
      return points[i].value
  }
  return null
}

function PingContent({
  points,
  charts,
  stats,
}: {
  points: Metric[]
  charts: ChartSpec[]
  stats: SeriesStat[]
}) {
  const rtt =
    pingLatest(points, "icmp.rtt_avg_ms") ?? pingLatest(points, "icmp.rtt_ms")
  const min = pingLatest(points, "icmp.rtt_min_ms")
  const max = pingLatest(points, "icmp.rtt_max_ms")
  const jitter = pingLatest(points, "icmp.jitter_ms")

  // Keep only avg + jitter in the ms chart; min/max/stddev live in the KPI strip
  // and distribution bar above, not as overlapping lines.
  const PING_CHART_METRICS = new Set([
    "icmp.rtt_avg_ms",
    "icmp.rtt_ms",
    "icmp.jitter_ms",
  ])
  const msChartRaw = charts.find((c) =>
    c.chart.series.some(
      (s) => s.metric === "icmp.rtt_avg_ms" || s.metric === "icmp.rtt_ms"
    )
  )
  const msChart = msChartRaw
    ? {
        ...msChartRaw,
        chart: {
          ...msChartRaw.chart,
          series: msChartRaw.chart.series.filter((s) =>
            PING_CHART_METRICS.has(s.metric)
          ),
        },
      }
    : undefined
  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <div className="grid grid-cols-1 divide-y-2 divide-border border-2 border-border sm:grid-cols-2 sm:divide-x-2 sm:divide-y-0">
        {(
          [
            { label: "Latency", value: rtt, unit: "ms" },
            { label: "Jitter", value: jitter, unit: "ms" },
          ] as const
        ).map(({ label, value, unit }) => (
          <div key={label} className="flex flex-col gap-1 px-4 py-3">
            <span className="font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
              {label}
            </span>
            <span className="font-mono text-xl font-bold tabular-nums">
              {value !== null ? formatWithUnit(value, unit) : "-"}
            </span>
          </div>
        ))}
      </div>

      {/* Latency distribution bar */}
      {min !== null && max !== null && rtt !== null && (
        <div className="space-y-2 border-2 border-border px-4 py-3">
          <p className="font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
            Distribusi Latency
          </p>
          <div className="relative h-5">
            <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 bg-muted" />
            {max > min && (
              <div
                className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 border-2 border-border bg-primary"
                style={{
                  left: `${Math.min(100, Math.max(0, ((rtt - min) / (max - min)) * 100))}%`,
                }}
              />
            )}
          </div>
          <div className="flex justify-between font-mono text-xs tabular-nums">
            <span className="text-muted-foreground">
              Min {formatWithUnit(min, "ms")}
            </span>
            <span className="font-bold">{formatWithUnit(rtt, "ms")}</span>
            <span className="text-muted-foreground">
              Max {formatWithUnit(max, "ms")}
            </span>
          </div>
        </div>
      )}

      {/* ms chart */}
      {msChart && (
        <ChartGrid
          charts={[msChart]}
          stats={stats}
          className="xl:grid-cols-1"
        />
      )}
    </div>
  )
}
