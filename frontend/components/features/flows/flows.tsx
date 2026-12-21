"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowDownToLine, ArrowUpFromLine, Globe2, Network, RefreshCw } from "lucide-react"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/layout/auth-guard"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/spinner"
import { PageHeader, PageLayout } from "@/components/layout/page-layout"
import {
  fetchDevices,
  fetchFlowASIPUsage,
  fetchFlowASUsage,
  type Device,
  type FlowASIPUsage,
  type FlowASUsage,
} from "@/lib/api"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

const ranges = [
  { label: "1 jam", hours: 1 },
  { label: "6 jam", hours: 6 },
  { label: "24 jam", hours: 24 },
]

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

// mbps formats a rate already in Mbit/s (computed by the backend).
function mbps(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "0 Mbps"
  return `${rate.toFixed(rate < 1 ? 3 : 2)} Mbps`
}

function number(value: number): string {
  return Number.isFinite(value) ? Math.round(value).toLocaleString("id-ID") : "—"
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

function FlowsContent() {
  const [hours, setHours] = useState(1)
  const [devices, setDevices] = useState<Device[]>([])
  const [targetId, setTargetId] = useState("")
  const [rows, setRows] = useState<FlowASUsage[]>([])
  const [showAll, setShowAll] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [selected, setSelected] = useState<FlowASUsage | null>(null)
  const [ips, setIps] = useState<FlowASIPUsage[]>([])
  const [ipLoading, setIpLoading] = useState(false)
  const [ipError, setIpError] = useState("")
  const fetching = useRef(false)
  const ipRequest = useRef(0)

  const openAS = useCallback(
    async (row: FlowASUsage) => {
      setSelected(row)
      setIps([])
      setIpError("")
      setIpLoading(true)
      const id = ++ipRequest.current
      try {
        const to = new Date()
        const from = new Date(to.getTime() - hours * 60 * 60 * 1000)
        const list = await fetchFlowASIPUsage({
          asn: row.asn,
          from: from.toISOString(),
          to: to.toISOString(),
          limit: 50,
          target_id: targetId || undefined,
        })
        if (id === ipRequest.current) setIps(list)
      } catch (caught) {
        if (id === ipRequest.current) {
          setIpError(caught instanceof Error ? caught.message : "Request failed")
        }
      } finally {
        if (id === ipRequest.current) setIpLoading(false)
      }
    },
    [hours, targetId]
  )

  useEffect(() => {
    let cancelled = false
    fetchDevices()
      .then((list) => {
        if (!cancelled) setDevices(list)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setError("")
    try {
      const to = new Date()
      const from = new Date(to.getTime() - hours * 60 * 60 * 1000)
      setRows(
        await fetchFlowASUsage({
          from: from.toISOString(),
          to: to.toISOString(),
          // Top-10 default comes from the server; only ask for more explicitly.
          limit: showAll ? 200 : undefined,
          target_id: targetId || undefined,
        })
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [hours, targetId, showAll])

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

  const visibleRows = rows
  const totalDownload = rows.reduce((sum, row) => sum + row.download_bytes, 0)
  const totalUpload = rows.reduce((sum, row) => sum + row.upload_bytes, 0)
  const maxDir = rows.reduce(
    (max, row) => Math.max(max, row.download_bytes, row.upload_bytes),
    0
  )

  return (
    <PageLayout>
      <PageHeader
        description="Volume download (remote → jaringan lokal) dan upload (lokal → remote) per Autonomous System, diresolusi lewat IPinfo."
        title="NetFlow"
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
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
                setShowAll(false)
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
              setShowAll(false)
              setTargetId(event.target.value)
            }}
            value={targetId}
          >
            <option value="">Semua perangkat</option>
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
          <Network aria-hidden="true" className="size-6 text-muted-foreground" />
          <p className="mt-3 font-medium">
            {targetId ? "Belum ada flow untuk perangkat ini" : "Belum ada flow"}
          </p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Arahkan exporter NetFlow/IPFIX (v5/v9/IPFIX) ke port UDP{" "}
            <span className="font-mono">2055</span> server ini. Data per AS muncul
            sekitar satu menit setelah flow baru masuk.
          </p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="border-2 border-border bg-card shadow-brutal p-5">
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <ArrowDownToLine aria-hidden="true" className="size-4 text-chart-4" />
                Total download
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {bytes(totalDownload)}
              </p>
            </div>
            <div className="border-2 border-border bg-card shadow-brutal p-5">
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <ArrowUpFromLine aria-hidden="true" className="size-4 text-chart-3" />
                Total upload
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {bytes(totalUpload)}
              </p>
            </div>
            <div className="border-2 border-border bg-card shadow-brutal p-5">
              <p className="text-sm text-muted-foreground">Jumlah AS</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
                {!showAll && rows.length >= 10 ? "10+" : number(rows.length)}
              </p>
            </div>
          </div>

          <section
            aria-label="Pemakaian volume per AS"
            className="border-2 border-border bg-card shadow-brutal"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border px-5 py-3">
              <div className="flex items-center gap-2">
                <Globe2 aria-hidden="true" className="size-4 text-muted-foreground" />
                <h2 className="font-mono text-xs font-bold tracking-wide uppercase">
                  Download &amp; upload per AS
                </h2>
              </div>
              <div className="flex items-center gap-4 font-mono text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block size-2.5 border border-border bg-chart-4" />
                  Download
                </span>
                <span className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block size-2.5 border border-border bg-chart-3" />
                  Upload
                </span>
              </div>
            </div>
            <ol className="divide-y-2 divide-border">
              {visibleRows.map((row, index) => {
                const isSentinel =
                  row.asn === "PRIVATE" || row.asn === "UNKNOWN"
                const dlWidth =
                  maxDir > 0
                    ? row.download_bytes > 0
                      ? Math.max(1, (row.download_bytes / maxDir) * 100)
                      : 0
                    : 0
                const ulWidth =
                  maxDir > 0
                    ? row.upload_bytes > 0
                      ? Math.max(1, (row.upload_bytes / maxDir) * 100)
                      : 0
                    : 0
                return (
                  <li
                    className="relative px-5 py-4 transition-colors hover:bg-muted/50 focus-within:bg-muted/50"
                    key={`${row.asn}-${row.country_code}`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <div className="flex min-w-0 items-baseline gap-3">
                        <span className="w-7 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                          {index + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <ASLabel row={row} />
                            {!isSentinel ? (
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {row.asn}
                                {/^[A-Za-z]{2}$/.test(row.country_code) ? (
                                  <span className="ml-1.5 inline-flex items-center gap-1 align-middle">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={`https://flagcdn.com/w20/${row.country_code.toLowerCase()}.png`}
                                      alt={row.country_code}
                                      width={16}
                                      height={12}
                                      loading="lazy"
                                      className="inline-block h-3 w-4 border border-border object-cover"
                                    />
                                    {row.country_code}
                                  </span>
                                ) : null}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                            {number(row.flows)} flow
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-xs font-bold tabular-nums">
                          <span className="text-chart-4">↓ {mbps(row.download_mbps)}</span>
                          {" · "}
                          <span className="text-chart-3">↑ {mbps(row.upload_mbps)}</span>
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          p95 ↓ {mbps(row.download_p95_mbps)} · ↑{" "}
                          {mbps(row.upload_p95_mbps)}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2.5 ml-10 space-y-1.5">
                      <div className="flex items-center gap-3">
                        <span className="flex w-20 shrink-0 items-center gap-1 font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
                          <ArrowDownToLine aria-hidden="true" className="size-3" />
                          Download
                        </span>
                        <div className="h-2 flex-1 border-2 border-border bg-muted">
                          <div
                            aria-hidden="true"
                            className="h-full bg-chart-4"
                            style={{ width: `${dlWidth}%` }}
                          />
                        </div>
                        <span className="w-24 shrink-0 text-right font-mono text-xs tabular-nums">
                          {bytes(row.download_bytes)}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="flex w-20 shrink-0 items-center gap-1 font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
                          <ArrowUpFromLine aria-hidden="true" className="size-3" />
                          Upload
                        </span>
                        <div className="h-2 flex-1 border-2 border-border bg-muted">
                          <div
                            aria-hidden="true"
                            className="h-full bg-chart-3"
                            style={{ width: `${ulWidth}%` }}
                          />
                        </div>
                        <span className="w-24 shrink-0 text-right font-mono text-xs tabular-nums">
                          {bytes(row.upload_bytes)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openAS(row)}
                      aria-label={`Lihat IP tujuan ${row.as_name || row.asn}`}
                      className="absolute inset-0 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    />
                  </li>
                )
              })}
            </ol>
            {showAll || rows.length >= 10 ? (
              <div className="border-t-2 border-border px-5 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setLoading(true)
                    setShowAll((value) => !value)
                  }}
                  className="font-mono text-xs font-bold tracking-wide text-muted-foreground uppercase underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {showAll ? "Tampilkan 10 teratas" : "Lihat daftar lengkap"}
                </button>
              </div>
            ) : null}
          </section>
        </>
      )}

      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-base">IP tujuan</DialogTitle>
            <DialogDescription>
              {selected
                ? `${selected.as_name || selected.asn}${selected.asn === "PRIVATE" || selected.asn === "UNKNOWN" ? "" : ` · ${selected.asn}`} · ${hours} jam terakhir${targetId ? " · perangkat terpilih" : ""}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {ipLoading ? (
            <p className="text-sm text-muted-foreground">Memuat IP…</p>
          ) : ipError ? (
            <Alert variant="destructive">{ipError}</Alert>
          ) : ips.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Belum ada data IP untuk AS ini dalam rentang waktu terpilih.
            </p>
          ) : (
            <ol className="max-h-96 divide-y-2 divide-border overflow-y-auto border-2 border-border">
              {ips.map((item) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5"
                  key={item.ip}
                >
                  <span className="font-mono text-xs font-medium">{item.ip}</span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums">
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <ArrowDownToLine aria-hidden="true" className="size-3 text-chart-4" />
                      {bytes(item.download_bytes)}
                    </span>
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <ArrowUpFromLine aria-hidden="true" className="size-3 text-chart-3" />
                      {bytes(item.upload_bytes)}
                    </span>
                    <span className="text-muted-foreground">
                      {number(item.flows)} flow
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>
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
