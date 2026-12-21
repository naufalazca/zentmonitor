"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Globe2,
  Network,
  RefreshCw,
} from "lucide-react"
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Sector,
  Tooltip,
  type PieSectorShapeProps,
} from "recharts"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/layout/auth-guard"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/spinner"
import { PageHeader, PageLayout } from "@/components/layout/page-layout"
import {
  fetchDevices,
  fetchFlowASUsage,
  fetchFlowTargets,
  type Device,
  type FlowASUsage,
  type FlowSummary,
} from "@/lib/api"
import { cn } from "@/lib/utils"

const ranges = [
  { label: "1 jam", hours: 1 },
  { label: "6 jam", hours: 6 },
  { label: "24 jam", hours: 24 },
]

const sliceColors = Array.from(
  { length: 10 },
  (_, i) => `var(--chart-${i + 1})`
)

// bytes formats a byte count in the largest readable unit.
function bytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let n = value
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i += 1
  }
  return `${n.toFixed(i === 0 ? 0 : 2)} ${units[i]}`
}

function number(value: number): string {
  return Number.isFinite(value)
    ? Math.round(value).toLocaleString("id-ID")
    : "—"
}

// mbps formats a rate already in Mbit/s (computed by the backend).
function mbps(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "0 Mbps"
  return `${rate.toFixed(rate < 1 ? 3 : 2)} Mbps`
}

function Slice({
  isActive,
  index,
  hovered,
  ...rest
}: PieSectorShapeProps & { hovered: number | null }) {
  const hot = isActive || hovered === index
  return (
    <Sector
      {...rest}
      opacity={hovered !== null && !hot ? 0.35 : 1}
      outerRadius={(rest.outerRadius ?? 0) + (hot ? 6 : 0)}
      style={{ cursor: "pointer", transition: "opacity 150ms ease" }}
    />
  )
}

function isSentinel(row: FlowASUsage): boolean {
  return row.asn === "PRIVATE" || row.asn === "UNKNOWN"
}

function Flag({ code }: { code: string }) {
  if (!/^[A-Za-z]{2}$/.test(code)) return null
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://flagcdn.com/w20/${code.toLowerCase()}.png`}
      alt=""
      width={16}
      height={12}
      loading="lazy"
      className="inline-block h-3 w-4 shrink-0 border border-border object-cover"
    />
  )
}

function ASLabel({ row }: { row: FlowASUsage }) {
  if (row.asn === "PRIVATE") {
    return <span className="font-medium">Jaringan lokal</span>
  }
  if (row.asn === "UNKNOWN") {
    return <span className="font-medium">Tidak diketahui</span>
  }
  return <span className="font-medium">{row.as_name || row.asn}</span>
}

function ASTooltip({
  active,
  payload,
  totalBytes,
}: {
  active?: boolean
  payload?: readonly { payload?: FlowASUsage }[]
  totalBytes?: number
}) {
  if (!active) return null
  const row = payload?.[0]?.payload
  if (!row) return null
  const share =
    totalBytes && totalBytes > 0
      ? ((row.total_bytes / totalBytes) * 100).toFixed(1)
      : null
  return (
    <div className="border-2 border-border bg-popover px-2.5 py-2 font-mono text-xs text-popover-foreground shadow-brutal">
      <div className="flex items-center gap-1.5 font-bold">
        <Flag code={row.country_code} />
        <span>{row.as_name || row.asn}</span>
      </div>
      <div className="mt-1 flex items-center gap-1.5 text-muted-foreground">
        {!isSentinel(row) ? <span>{row.asn}</span> : null}
        {row.country_code && /^[A-Za-z]{2}$/.test(row.country_code) ? (
          <span>{row.country_code}</span>
        ) : null}
      </div>
      <div className="mt-1 flex items-center gap-2 tabular-nums">
        <span>{bytes(row.total_bytes)}</span>
        {share ? (
          <span className="text-muted-foreground">({share}%)</span>
        ) : null}
      </div>
      <div className="mt-1 flex flex-col gap-0.5 tabular-nums">
        <span className="text-chart-4">
          ↓ {mbps(row.download_mbps)} · p95 {mbps(row.download_p95_mbps)}
        </span>
        <span className="text-chart-3">
          ↑ {mbps(row.upload_mbps)} · p95 {mbps(row.upload_p95_mbps)}
        </span>
      </div>
    </div>
  )
}

function FlowsContent() {
  const [hours, setHours] = useState(1)
  const [devices, setDevices] = useState<Device[]>([])
  const [targetId, setTargetId] = useState("")
  const [ready, setReady] = useState(false)
  const [rows, setRows] = useState<FlowASUsage[]>([])
  const [summary, setSummary] = useState<FlowSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [hovered, setHovered] = useState<number | null>(null)
  const fetching = useRef(false)
  const router = useRouter()

  const openAS = useCallback(
    (row: FlowASUsage) => {
      const query = new URLSearchParams({
        asn: row.asn,
        name: row.as_name,
        country: row.country_code,
        hours: String(hours),
      })
      if (targetId) {
        query.set("target_id", targetId)
        const device = devices.find((item) => item.id === targetId)
        if (device) query.set("device", device.name)
      }
      router.push(`/flows/detail?${query.toString()}`)
    },
    [devices, hours, router, targetId]
  )

  // Only devices that recently exported flows are offered; the first one is
  // selected automatically so the page opens with data.
  useEffect(() => {
    let cancelled = false
    Promise.all([fetchDevices(), fetchFlowTargets()])
      .then(([all, active]) => {
        if (cancelled) return
        const ids = new Set(active)
        const list = all.filter((device) => ids.has(device.id))
        setDevices(list)
        setTargetId(list[0]?.id ?? "")
      })
      .catch((caught) => {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Request failed")
        }
      })
      .finally(() => {
        if (!cancelled) setReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const load = useCallback(async () => {
    if (!ready || fetching.current) return
    if (devices.length === 0) {
      setRows([])
      setSummary(null)
      setLoading(false)
      return
    }
    fetching.current = true
    setError("")
    try {
      const to = new Date()
      const from = new Date(to.getTime() - hours * 60 * 60 * 1000)
      const result = await fetchFlowASUsage({
        from: from.toISOString(),
        to: to.toISOString(),
        limit: 10,
        target_id: targetId || undefined,
      })
      setRows(result.rows)
      setSummary(result.summary)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [ready, devices.length, hours, targetId])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  // Agregat di-flush tiap 30s, jadi polling 30s sudah cukup menangkap bucket
  // baru tanpa membebani API.
  useEffect(() => {
    const timer = window.setInterval(() => void load(), 30_000)
    return () => window.clearInterval(timer)
  }, [load])

  const totalDownload =
    summary?.download_bytes ??
    rows.reduce((sum, row) => sum + row.download_bytes, 0)
  const totalUpload =
    summary?.upload_bytes ??
    rows.reduce((sum, row) => sum + row.upload_bytes, 0)
  const totalBytes =
    summary?.total_bytes ?? rows.reduce((sum, row) => sum + row.total_bytes, 0)
  const downloadMbps =
    summary?.download_mbps ??
    rows.reduce((sum, row) => sum + row.download_mbps, 0)
  const uploadMbps =
    summary?.upload_mbps ?? rows.reduce((sum, row) => sum + row.upload_mbps, 0)
  const downloadP95 =
    summary?.download_p95_mbps ??
    Math.max(0, ...rows.map((row) => row.download_p95_mbps))
  const uploadP95 =
    summary?.upload_p95_mbps ??
    Math.max(0, ...rows.map((row) => row.upload_p95_mbps))

  return (
    <PageLayout>
      <PageHeader
        description="Volume download (remote → jaringan lokal) dan upload (lokal → remote) per Autonomous System, diresolusi lewat IPinfo."
        title="NetFlow"
        actions={
          <Button
            variant="outline"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            Muat ulang
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {ranges.map((range) => {
          const active = hours === range.hours
          return (
            <button
              aria-pressed={active}
              className={cn(
                "flex h-8 items-center border-2 px-3 font-mono text-xs font-bold uppercase transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                active
                  ? "border-border bg-primary text-primary-foreground shadow-brutal-sm"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              )}
              key={range.hours}
              onClick={() => {
                setLoading(true)
                setHours(range.hours)
              }}
              type="button"
            >
              {range.label}
            </button>
          )
        })}
        <label className="ml-auto flex items-center gap-2">
          <span className="font-mono text-[10px] font-bold tracking-[0.14em] text-muted-foreground uppercase">
            Perangkat
          </span>
          <select
            className="h-8 max-w-56 cursor-pointer border-2 border-border bg-card px-2 font-mono text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onChange={(event) => {
              setLoading(true)
              setTargetId(event.target.value)
            }}
            value={targetId}
          >
            {devices.length === 0 ? (
              <option value="">Tidak ada perangkat</option>
            ) : null}
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {loading && rows.length === 0 ? (
        <LoadingState label="Memuat data NetFlow…" />
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center border-2 border-dashed border-border bg-card px-6 py-12 text-center">
          <Network
            aria-hidden="true"
            className="size-6 text-muted-foreground"
          />
          <p className="mt-3 font-medium">
            {devices.length === 0
              ? "Belum ada perangkat dengan data NetFlow"
              : "Belum ada flow untuk perangkat ini"}
          </p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Arahkan exporter NetFlow/IPFIX (v5/v9/IPFIX) ke port UDP{" "}
            <span className="font-mono">2055</span> server ini. Data per AS
            muncul sekitar satu menit setelah flow baru masuk.
          </p>
        </div>
      ) : (
        <>
          <section
            aria-label="Pemakaian volume per AS"
            className="border-2 border-border bg-card shadow-brutal"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border px-5 py-3">
              <div className="flex items-center gap-2">
                <Globe2
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                <h2 className="font-mono text-xs font-bold tracking-wide uppercase">
                  10 koneksi teratas per AS
                </h2>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {number(rows.length)} AS
                </span>
              </div>
              <p className="font-mono text-[11px] text-muted-foreground">
                Arahkan kursor ke potongan untuk ASN &amp; negara
              </p>
            </div>
            <div className="grid lg:grid-cols-2">
              <div className="flex min-w-0 flex-col border-b-2 border-border p-4 lg:border-r-2 lg:border-b-0">
                <div className="min-w-0">
                  <ResponsiveContainer width="100%" height={400}>
                    <PieChart accessibilityLayer>
                      <Tooltip
                        content={<ASTooltip totalBytes={totalBytes} />}
                        wrapperStyle={{ outline: "none", zIndex: 20 }}
                      />
                      <Pie
                        data={rows}
                        dataKey="total_bytes"
                        nameKey="asn"
                        cx="50%"
                        cy="50%"
                        innerRadius="62%"
                        outerRadius="94%"
                        paddingAngle={1}
                        cornerRadius={2}
                        isAnimationActive={false}
                        stroke="var(--border)"
                        strokeWidth={2}
                        shape={(props: PieSectorShapeProps) => (
                          <Slice {...props} hovered={hovered} />
                        )}
                        onMouseEnter={(_, index) => setHovered(index)}
                        onMouseLeave={() => setHovered(null)}
                        onClick={(data) =>
                          openAS((data.payload ?? data) as FlowASUsage)
                        }
                      >
                        {rows.map((row, index) => (
                          <Cell
                            fill={sliceColors[index % sliceColors.length]}
                            key={`${row.asn}-${row.country_code}`}
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center border-t-2 border-border px-2 pt-4 pb-2 text-center">
                  <span className="font-mono text-[10px] font-bold tracking-[0.16em] text-muted-foreground uppercase">
                    Total traffic
                  </span>
                  <span className="mt-0.5 font-mono text-xl font-bold tabular-nums">
                    {bytes(totalBytes)}
                  </span>
                  <div className="mt-3 grid w-full grid-cols-2 gap-3">
                    <div className="border-2 border-border bg-muted/40 px-4 py-3 text-left">
                      <p className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                        <ArrowDownToLine
                          aria-hidden="true"
                          className="size-3.5 text-chart-4"
                        />
                        Download
                      </p>
                      <p className="mt-1 font-mono text-2xl font-bold text-chart-4 tabular-nums">
                        {mbps(downloadMbps)}
                      </p>
                      <p className="font-mono text-sm font-bold text-chart-4 tabular-nums">
                        p95 {mbps(downloadP95)}
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {bytes(totalDownload)}
                      </p>
                    </div>
                    <div className="border-2 border-border bg-muted/40 px-4 py-3 text-left">
                      <p className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                        <ArrowUpFromLine
                          aria-hidden="true"
                          className="size-3.5 text-chart-3"
                        />
                        Upload
                      </p>
                      <p className="mt-1 font-mono text-2xl font-bold text-chart-3 tabular-nums">
                        {mbps(uploadMbps)}
                      </p>
                      <p className="font-mono text-sm font-bold text-chart-3 tabular-nums">
                        p95 {mbps(uploadP95)}
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {bytes(totalUpload)}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
              <ol className="divide-y-2 divide-border">
                {rows.map((row, index) => (
                  <li
                    key={`${row.asn}-${row.country_code}`}
                    onMouseEnter={() => setHovered(index)}
                    onMouseLeave={() => setHovered(null)}
                  >
                    <button
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                        hovered === index && "bg-muted/50"
                      )}
                      onClick={() => openAS(row)}
                      type="button"
                    >
                      <span className="w-4 shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {index + 1}
                      </span>
                      <span
                        aria-hidden="true"
                        className="size-3 shrink-0 border border-border"
                        style={{
                          backgroundColor:
                            sliceColors[index % sliceColors.length],
                        }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-sm">
                          <ASLabel row={row} />
                          <Flag code={row.country_code} />
                        </span>
                        <span className="block font-mono text-[11px] text-muted-foreground">
                          {!isSentinel(row) ? `${row.asn} · ` : ""}
                          {number(row.flows)} flow
                        </span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1 font-mono tabular-nums">
                          <span className="flex items-baseline gap-1.5">
                            <ArrowDownToLine
                              aria-hidden="true"
                              className="size-3.5 shrink-0 translate-y-0.5 text-chart-4"
                            />
                            <span className="text-sm font-bold text-chart-4">
                              {mbps(row.download_mbps)}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              p95 {mbps(row.download_p95_mbps)}
                            </span>
                          </span>
                          <span className="flex items-baseline gap-1.5">
                            <ArrowUpFromLine
                              aria-hidden="true"
                              className="size-3.5 shrink-0 translate-y-0.5 text-chart-3"
                            />
                            <span className="text-sm font-bold text-chart-3">
                              {mbps(row.upload_mbps)}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              p95 {mbps(row.upload_p95_mbps)}
                            </span>
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right font-mono text-xs tabular-nums">
                        <span className="block font-bold">
                          {bytes(row.total_bytes)}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          {totalBytes > 0
                            ? `${((row.total_bytes / totalBytes) * 100).toFixed(1)}%`
                            : "0%"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </>
      )}
    </PageLayout>
  )
}

export function Flows() {
  return (
    <AuthGuard>
      <FlowsContent />
    </AuthGuard>
  )
}
