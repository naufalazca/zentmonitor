"use client"

import { RefreshCw } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  fetchMetrics,
  type SeriesStat,
  type TopologyEdge,
  type TopologyNode,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import { tickStyle } from "@/components/features/sensors/chart-axes"
import {
  formatDateTime,
  formatTime,
  formatTooltipTime,
  formatValue,
  formatWithUnit,
} from "@/components/features/sensors/chart-utils"
import { formatBps, type L2TransitInfo } from "./topology-utils"

type ChartPoint = {
  ts: number
  rx?: number
  tx?: number
}

type EndpointOption = {
  side: "source" | "target"
  targetId: string
  ifIndex: string
  ifName: string
  nodeName: string
}

type EndpointSeries = {
  option: EndpointOption
  points: ChartPoint[]
  rxStat?: SeriesStat
  txStat?: SeriesStat
}

type LoadedTraffic = {
  key: string
  activeSeries: EndpointSeries[]
  error: string | null
}

const RANGES = [
  { label: "1j", ms: 60 * 60 * 1000 },
  { label: "6j", ms: 6 * 60 * 60 * 1000 },
  { label: "24j", ms: 24 * 60 * 60 * 1000 },
  { label: "7h", ms: 7 * 24 * 60 * 60 * 1000 },
] as const

const DOWNLOAD_COLOR = "var(--color-success)"
const UPLOAD_COLOR = "var(--color-destructive)"

function buildEndpointOptions(
  edge: TopologyEdge,
  srcNode?: TopologyNode,
  dstNode?: TopologyNode
): EndpointOption[] {
  const options: EndpointOption[] = []
  if (
    edge.source_kind === "target" &&
    srcNode?.target_id &&
    edge.source_if_index
  ) {
    options.push({
      side: "source",
      targetId: srcNode.target_id,
      ifIndex: edge.source_if_index,
      ifName: edge.source_if_name || `if${edge.source_if_index}`,
      nodeName: srcNode.name,
    })
  }
  if (
    edge.target_kind === "target" &&
    dstNode?.target_id &&
    edge.target_if_index
  ) {
    options.push({
      side: "target",
      targetId: dstNode.target_id,
      ifIndex: edge.target_if_index,
      ifName: edge.target_if_name || `if${edge.target_if_index}`,
      nodeName: dstNode.name,
    })
  }
  return options
}

function pickDefaultSeries(
  series: EndpointSeries[],
  isTransit: boolean
): EndpointSeries | null {
  if (series.length === 0) return null
  if (series.length === 1) return series[0]
  // On shared L2 transit links, the downstream target port better reflects
  // traffic to that node than the hub port (which may aggregate several peers).
  if (isTransit) {
    const target = series.find((s) => s.option.side === "target")
    if (target) return target
  }
  return series[0]
}

async function loadEndpointSeries(
  option: EndpointOption,
  fromIso: string,
  toIso: string
): Promise<EndpointSeries> {
  const res = await fetchMetrics({
    targetId: option.targetId,
    metric: ["ifInOctets", "ifOutOctets"],
    from: fromIso,
    to: toIso,
  })
  const byTs = new Map<number, ChartPoint>()
  for (const p of res.points) {
    if (String(p.labels?.ifIndex ?? "") !== option.ifIndex) continue
    const ts = Date.parse(p.ts)
    if (!Number.isFinite(ts)) continue
    let row = byTs.get(ts)
    if (!row) {
      row = { ts }
      byTs.set(ts, row)
    }
    if (p.metric === "ifInOctets") row.rx = p.value
    else if (p.metric === "ifOutOctets") row.tx = p.value
  }
  const points = [...byTs.values()].sort((a, b) => a.ts - b.ts)
  const rxStat = res.stats.find(
    (s) => s.metric === "ifInOctets" && s.series_id === option.ifIndex
  )
  const txStat = res.stats.find(
    (s) => s.metric === "ifOutOctets" && s.series_id === option.ifIndex
  )
  return { option, points, rxStat, txStat }
}

function EdgeTrafficTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean
  payload?: Array<{
    dataKey?: string
    name?: string
    value?: number
    color?: string
  }>
  label?: number
}) {
  if (!active || !payload?.length || typeof label !== "number") return null
  return (
    <div className="border-2 border-border bg-card px-2 py-1.5 font-mono text-[10px] shadow-brutal-sm">
      <div className="mb-1 text-[9px] font-bold text-muted-foreground">
        {formatTooltipTime(label)}
      </div>
      {payload.map((entry) => {
        if (typeof entry.value !== "number") return null
        return (
          <div
            className="flex items-center justify-between gap-3 font-bold tabular-nums"
            key={String(entry.dataKey)}
          >
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block size-2 border border-border"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span>{formatWithUnit(entry.value, "bps")}</span>
          </div>
        )
      })}
    </div>
  )
}

export function EdgeTrafficChart({
  edge,
  srcNode,
  dstNode,
  transit,
}: {
  edge: TopologyEdge
  srcNode?: TopologyNode
  dstNode?: TopologyNode
  transit?: L2TransitInfo
}) {
  const options = useMemo(
    () => buildEndpointOptions(edge, srcNode, dstNode),
    [dstNode, edge, srcNode]
  )
  const [sideChoice, setSideChoice] = useState<{
    edgeId: string
    side: "source" | "target"
  } | null>(null)
  const [rangeMs, setRangeMs] = useState<number>(RANGES[0].ms)
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [loaded, setLoaded] = useState<LoadedTraffic | null>(null)
  const requestIdRef = useRef(0)

  const optionsKey = options
    .map((o) => `${o.side}:${o.targetId}:${o.ifIndex}`)
    .join(",")
  const requestKey = optionsKey
    ? `${edge.id}|${optionsKey}|${rangeMs}|${refreshNonce}`
    : ""

  useEffect(() => {
    if (options.length === 0) return
    const key = requestKey
    const id = ++requestIdRef.current
    const to = new Date()
    const from = new Date(to.getTime() - rangeMs)
    const fromIso = from.toISOString()
    const toIso = to.toISOString()

    // Probe all managed sides in parallel so whichever interface actually has
    // traffic history is picked automatically and inactive sides stay hidden.
    Promise.allSettled(
      options.map((option) => loadEndpointSeries(option, fromIso, toIso))
    ).then((results) => {
      if (id !== requestIdRef.current) return
      const activeSeries: EndpointSeries[] = []
      let firstError: string | null = null
      for (const result of results) {
        if (result.status === "fulfilled") {
          if (result.value.points.length > 0) {
            activeSeries.push(result.value)
          }
        } else if (!firstError) {
          firstError =
            result.reason instanceof Error
              ? result.reason.message
              : "Gagal memuat grafik traffic"
        }
      }
      setLoaded({
        key,
        activeSeries,
        error: activeSeries.length === 0 ? firstError : null,
      })
    })
  }, [options, rangeMs, requestKey])

  if (options.length === 0) {
    return (
      <div className="border-2 border-dashed border-border p-2.5 text-center font-mono text-[10px] text-muted-foreground">
        Grafik traffic tidak tersedia karena interface belum terpetakan ke
        device SNMP.
      </div>
    )
  }

  const loading = !loaded || loaded.key !== requestKey
  const error = loaded?.key === requestKey ? loaded.error : null
  const activeSeries = loaded?.key === requestKey ? loaded.activeSeries : []

  const selected =
    (sideChoice && sideChoice.edgeId === edge.id
      ? activeSeries.find((s) => s.option.side === sideChoice.side)
      : undefined) ?? pickDefaultSeries(activeSeries, Boolean(transit))

  const points = selected?.points ?? []
  const rxStat = selected?.rxStat
  const txStat = selected?.txStat
  const latest = points[points.length - 1]
  const showDateTick = rangeMs >= 24 * 60 * 60 * 1000

  return (
    <div className="space-y-2 border-2 border-border bg-background p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[9.5px] font-extrabold uppercase tracking-wider text-muted-foreground">
          Grafik Traffic
        </span>
        <div className="flex items-center gap-1">
          <div
            aria-label="Rentang waktu traffic"
            className="inline-flex border border-border bg-card"
            role="group"
          >
            {RANGES.map((opt) => (
              <button
                aria-pressed={rangeMs === opt.ms}
                className={cn(
                  "px-1.5 py-0.5 font-mono text-[9px] font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  rangeMs === opt.ms
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
                key={opt.ms}
                onClick={() => setRangeMs(opt.ms)}
                type="button"
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            aria-label="Muat ulang grafik traffic"
            className="flex size-5 items-center justify-center border border-border bg-card text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            disabled={loading}
            onClick={() => setRefreshNonce((n) => n + 1)}
            type="button"
          >
            <RefreshCw
              aria-hidden="true"
              className={cn("size-2.5", loading && "animate-spin")}
            />
          </button>
        </div>
      </div>

      {!loading && activeSeries.length > 1 ? (
        <div
          aria-label="Pilih sisi interface aktif"
          className="grid grid-cols-2 gap-1"
          role="group"
        >
          {activeSeries.map(({ option }) => (
            <button
              aria-pressed={option.side === selected?.option.side}
              className={cn(
                "truncate border border-border px-1.5 py-1 text-left font-mono text-[9px] font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                option.side === selected?.option.side
                  ? "bg-primary text-primary-foreground"
                  : "bg-card text-foreground hover:bg-muted"
              )}
              key={option.side}
              onClick={() =>
                setSideChoice({ edgeId: edge.id, side: option.side })
              }
              title={`${option.nodeName} · ${option.ifName}`}
              type="button"
            >
              {option.ifName}
            </button>
          ))}
        </div>
      ) : selected ? (
        <p
          className="truncate font-mono text-[9.5px] font-bold text-foreground"
          title={`${selected.option.nodeName} · ${selected.option.ifName}`}
        >
          {selected.option.nodeName} · {selected.option.ifName}
        </p>
      ) : null}

      {loading ? (
        <div className="flex h-[132px] items-center justify-center border border-dashed border-border font-mono text-[10px] text-muted-foreground">
          Memuat traffic…
        </div>
      ) : error ? (
        <div className="flex h-[132px] items-center justify-center border border-destructive bg-destructive/10 p-2 text-center font-mono text-[10px] text-destructive">
          {error}
        </div>
      ) : !selected || points.length === 0 ? (
        <div className="flex h-[132px] flex-col items-center justify-center gap-1 border border-dashed border-border p-2 text-center font-mono text-[10px] text-muted-foreground">
          <span>Belum ada histori traffic.</span>
          <span className="text-[9px]">
            Pastikan polling interface aktif pada salah satu sisi link ini.
          </span>
        </div>
      ) : (
        <>
          <div className="h-[132px] w-full">
            <ResponsiveContainer height="100%" width="100%">
              <AreaChart
                data={points}
                margin={{ top: 6, right: 4, bottom: 0, left: -14 }}
              >
                <CartesianGrid
                  stroke="color-mix(in oklab, var(--border) 30%, transparent)"
                  strokeDasharray="2 2"
                  vertical={false}
                />
                <XAxis
                  dataKey="ts"
                  minTickGap={24}
                  tick={tickStyle}
                  tickFormatter={(val: number) =>
                    showDateTick ? formatDateTime(val) : formatTime(val)
                  }
                  tickLine={false}
                  type="number"
                  domain={["dataMin", "dataMax"]}
                />
                <YAxis
                  tick={tickStyle}
                  tickFormatter={(val: number) => formatBps(val)}
                  tickLine={false}
                  width={48}
                />
                <Tooltip content={<EdgeTrafficTooltip />} />
                <Area
                  dataKey="rx"
                  fill={DOWNLOAD_COLOR}
                  fillOpacity={0.18}
                  isAnimationActive={false}
                  name="Download"
                  stroke={DOWNLOAD_COLOR}
                  strokeWidth={1.75}
                  type="monotone"
                  connectNulls
                />
                <Area
                  dataKey="tx"
                  fill={UPLOAD_COLOR}
                  fillOpacity={0.14}
                  isAnimationActive={false}
                  name="Upload"
                  stroke={UPLOAD_COLOR}
                  strokeWidth={1.75}
                  type="monotone"
                  connectNulls
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-2 gap-1.5 font-mono text-[9px] tabular-nums">
            <div className="border border-border bg-card p-1.5">
              <div className="flex items-center gap-1 font-extrabold text-success">
                <span
                  aria-hidden="true"
                  className="inline-block size-1.5 bg-success"
                />
                DL {latest?.rx != null ? `${formatBps(latest.rx)}bps` : "—"}
              </div>
              {rxStat ? (
                <div className="mt-0.5 text-muted-foreground">
                  Avg {formatValue(rxStat.avg, "bps")} · Max{" "}
                  {formatValue(rxStat.max, "bps")}
                </div>
              ) : null}
            </div>
            <div className="border border-border bg-card p-1.5">
              <div className="flex items-center gap-1 font-extrabold text-destructive">
                <span
                  aria-hidden="true"
                  className="inline-block size-1.5 bg-destructive"
                />
                UL {latest?.tx != null ? `${formatBps(latest.tx)}bps` : "—"}
              </div>
              {txStat ? (
                <div className="mt-0.5 text-muted-foreground">
                  Avg {formatValue(txStat.avg, "bps")} · Max{" "}
                  {formatValue(txStat.max, "bps")}
                </div>
              ) : null}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
