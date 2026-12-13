"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { FileDown } from "lucide-react"

import { downloadTrafficPdf, fetchMetrics, type SeriesStat } from "@/lib/api"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

import { ChartGrid, downSpans, makeChart, type ChartSpec } from "./chart"
import { MetricRangeControls, RANGE_OPTIONS } from "./metric-range-controls"
import { type Sensor } from "./sensors"

type Loaded = {
  key: string
  specs: ChartSpec[]
  stats: SeriesStat[]
  bucketSeconds?: number
  error: string | null
}

// SensorDialog is the second half of the PRTG idea: history only exists after
// a sensor is picked. The dialog owns its own fetch and range so the page can
// stay on a single live window; the page pauses polling while it is open.
// The sensor is passed by value from the live grid, so metric and seriesId
// pin the graph to this line even though the page's points keep refreshing.
export function SensorDialog({
  sensor,
  targetId,
  onClose,
}: {
  sensor: Sensor | null
  targetId: string
  onClose: () => void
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

  // Traffic has exactly two channels. Also sanitize a dialog left open across
  // HMR: its pinned sensor may predate this invariant.
  const lines =
    sensor?.label === "Traffic"
      ? sensor.series.filter((line) => /^if(In|Out)Octets$/.test(line.metric))
      : (sensor?.series ?? [])
  // Identity of the sensor's lines, stable across the page's polling renders.
  const sensorKey = lines
    .map((line) => `${line.metric}|${line.seriesId}`)
    .join(",")
  const requestKey = `${sensorKey}|${rangeMs}`

  useEffect(() => {
    if (!sensor || !targetId) return
    const key = `${sensorKey}|${rangeMs}`
    const id = ++requestId.current
    const to = new Date()
    const fail = (message: string) => {
      if (id === requestId.current)
        setLoaded({ key, specs: [], stats: [], error: message })
    }
    // icmp.up rides along in the same request: it is ~8ms of server work and the
    // only honest source for "the device was down here" (every other metric is
    // simply absent during an outage). The series filter below drops it again
    // unless this sensor IS the reachability tile.
    const wanted = new Set([...lines.map((line) => line.metric), "icmp.up"])
    fetchMetrics({
      targetId,
      metric: [...wanted],
      from: new Date(to.getTime() - rangeMs).toISOString(),
      to: to.toISOString(),
    })
      .then((result) => {
        if (id !== requestId.current) return
        const chart = makeChart(result.points)
        // A long-lived series can be served under one identity per label set;
        // keep only this tile's lines.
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
        const fallback = !kept.length && sensor.series[0]?.metric !== "icmp.up"
        const shown = fallback
          ? chart.series.filter((item) => item.metric === "icmp.up")
          : kept
        const baseName = fallback
          ? `${sensor.label} · Reachability`
          : sensor.section
            ? `${sensor.label} · ${sensor.section}`
            : sensor.label
        // A merged sensor (Ping) carries lines in different units, so each unit
        // gets its own chart instead of one axis mixing ms and %.
        const units = [...new Set(shown.map((item) => item.unit))]
        const charts = units.map((unit) => ({
          name: units.length > 1 ? `${baseName} · ${unit}` : baseName,
          chart: {
            data: chart.data,
            series: shown.filter((item) => item.unit === unit),
          },
          down: downSpans(result.points, to.getTime()),
        }))
        setLoaded({
          key,
          specs: shown.length ? charts : [],
          stats: result.stats,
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
  // hand the PDF exactly the interfaces this dialog is charting.
  const trafficInterfaces = useMemo(
    () => [
      ...new Set(
        (sensor?.series ?? [])
          .filter((line) => /^if(In|Out)Octets$/.test(line.metric))
          .map((line) => line.seriesId)
          .filter(Boolean)
      ),
    ],
    [sensor]
  )
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const exportTraffic = async () => {
    setExporting(true)
    setExportError(null)
    const to = new Date()
    try {
      await downloadTrafficPdf({
        targetId,
        from: new Date(to.getTime() - rangeMs).toISOString(),
        to: to.toISOString(),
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="text-lg tracking-tight">
            {sensor
              ? sensor.section
                ? `${sensor.label} · ${sensor.section}`
                : sensor.label
              : "Grafik sensor"}
          </DialogTitle>
          <DialogDescription>
            Nilai saat ini {sensor?.spokenText ?? "—"} · pilih rentang untuk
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
        ) : charts.length ? (
          <ChartGrid
            charts={charts}
            stats={current.stats}
            className="xl:grid-cols-1"
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            Tidak ada data untuk sensor ini pada rentang yang dipilih.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
