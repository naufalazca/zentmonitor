"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  Globe2,
  RefreshCw,
} from "lucide-react"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/layout/auth-guard"
import { Button, buttonVariants } from "@/components/ui/button"
import { LoadingState } from "@/components/ui/spinner"
import { PageHeader, PageLayout } from "@/components/layout/page-layout"
import {
  fetchFlowASIPUsage,
  fetchFlowASUsage,
  type FlowASIPUsage,
  type FlowASUsage,
} from "@/lib/api"
import { cn } from "@/lib/utils"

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

function mbps(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "0 Mbps"
  return `${rate.toFixed(rate < 1 ? 3 : 2)} Mbps`
}

function number(value: number): string {
  return Number.isFinite(value)
    ? Math.round(value).toLocaleString("id-ID")
    : "—"
}

function isSentinel(asn: string): boolean {
  return asn === "PRIVATE" || asn === "UNKNOWN"
}

export type FlowsDetailParams = {
  asn: string
  name: string
  country: string
  hours: number
  targetId: string
  device: string
}

function FlowsDetailContent({ params }: { params: FlowsDetailParams }) {
  const { asn, name, country, hours, targetId, device } = params
  const [ips, setIps] = useState<FlowASIPUsage[]>([])
  const [row, setRow] = useState<FlowASUsage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [nonce, setNonce] = useState(0)

  const load = useCallback(async () => {
    setError("")
    const to = new Date()
    const from = new Date(to.getTime() - hours * 60 * 60 * 1000)
    try {
      const [list, over] = await Promise.all([
        fetchFlowASIPUsage({
          asn,
          from: from.toISOString(),
          to: to.toISOString(),
          limit: 200,
          target_id: targetId || undefined,
        }),
        fetchFlowASUsage({
          from: from.toISOString(),
          to: to.toISOString(),
          limit: 200,
          target_id: targetId || undefined,
        }),
      ])
      setIps(list)
      setRow(over.rows.find((item) => item.asn === asn) ?? null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
    }
  }, [asn, hours, targetId])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load, nonce])

  const title =
    asn === "PRIVATE"
      ? "Jaringan lokal"
      : asn === "UNKNOWN"
        ? "Tidak diketahui"
        : name || asn

  return (
    <PageLayout>
      <PageHeader
        description={`${isSentinel(asn) ? title : `${name || asn} · ${asn}`}${country ? ` · ${country}` : ""} · ${hours} jam terakhir${device ? ` · ${device}` : ""}`}
        title={title}
        actions={
          <>
            <Link
              className={buttonVariants({ variant: "outline" })}
              href="/flows"
            >
              <ArrowLeft className="size-4" />
              Kembali
            </Link>
            <Button
              variant="outline"
              onClick={() => {
                setLoading(true)
                setNonce((value) => value + 1)
              }}
              disabled={loading}
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
              Muat ulang
            </Button>
          </>
        }
      />

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {row ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="border-2 border-border bg-card p-5 shadow-brutal">
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <ArrowDownToLine
                aria-hidden="true"
                className="size-4 text-chart-4"
              />
              Download
            </p>
            <p className="mt-1 font-mono text-2xl font-bold text-chart-4 tabular-nums">
              {mbps(row.download_mbps)}
            </p>
            <p className="font-mono text-sm font-bold text-chart-4 tabular-nums">
              p95 {mbps(row.download_p95_mbps)}
            </p>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
              {bytes(row.download_bytes)} · {number(row.download_packets)} paket
            </p>
          </div>
          <div className="border-2 border-border bg-card p-5 shadow-brutal">
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <ArrowUpFromLine
                aria-hidden="true"
                className="size-4 text-chart-3"
              />
              Upload
            </p>
            <p className="mt-1 font-mono text-2xl font-bold text-chart-3 tabular-nums">
              {mbps(row.upload_mbps)}
            </p>
            <p className="font-mono text-sm font-bold text-chart-3 tabular-nums">
              p95 {mbps(row.upload_p95_mbps)}
            </p>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
              {bytes(row.upload_bytes)} · {number(row.upload_packets)} paket
            </p>
          </div>
          <div className="border-2 border-border bg-card p-5 shadow-brutal">
            <p className="text-sm text-muted-foreground">Total AS</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums">
              {bytes(row.total_bytes)}
            </p>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
              {number(row.flows)} flow ·{" "}
              {number(row.download_packets + row.upload_packets)} paket
            </p>
          </div>
        </div>
      ) : null}

      <section
        aria-label="Daftar IP tujuan"
        className="border-2 border-border bg-card shadow-brutal"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border px-5 py-3">
          <div className="flex items-center gap-2">
            <Globe2
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <h2 className="font-mono text-xs font-bold tracking-wide uppercase">
              Daftar IP tujuan
            </h2>
            <span className="font-mono text-[10px] text-muted-foreground">
              {number(ips.length)} IP
            </span>
          </div>
          <p className="font-mono text-[11px] text-muted-foreground">
            Maks. 200 IP dengan volume terbesar
          </p>
        </div>
        {loading ? (
          <div className="p-5">
            <LoadingState label="Memuat data IP…" />
          </div>
        ) : ips.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">
            Belum ada data IP untuk AS ini dalam rentang waktu terpilih.
          </p>
        ) : (
          <ol className="divide-y-2 divide-border">
            {ips.map((item, index) => (
              <li
                className="grid gap-2 px-5 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4"
                key={item.ip}
              >
                <span className="hidden font-mono text-[11px] text-muted-foreground tabular-nums sm:block">
                  {index + 1}
                </span>
                <span className="min-w-0">
                  <span className="block font-mono text-sm font-medium break-all">
                    {item.ip}
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                    <span>{number(item.flows)} flow</span>
                    <span>{number(item.download_packets)} paket ↓</span>
                    <span>{number(item.upload_packets)} paket ↑</span>
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums sm:justify-end">
                  <span className="flex items-baseline gap-1 text-chart-4">
                    <ArrowDownToLine aria-hidden="true" className="size-3.5" />
                    {bytes(item.download_bytes)}
                  </span>
                  <span className="flex items-baseline gap-1 text-chart-3">
                    <ArrowUpFromLine aria-hidden="true" className="size-3.5" />
                    {bytes(item.upload_bytes)}
                  </span>
                  <span className="w-24 text-right font-bold">
                    {bytes(item.total_bytes)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </PageLayout>
  )
}

export function FlowsDetail() {
  const query = useSearchParams()
  const hours = Number(query.get("hours"))
  const params: FlowsDetailParams = {
    asn: query.get("asn") ?? "",
    name: query.get("name") ?? "",
    country: query.get("country") ?? "",
    hours: Number.isFinite(hours) && hours > 0 ? hours : 1,
    targetId: query.get("target_id") ?? "",
    device: query.get("device") ?? "",
  }
  return (
    <AuthGuard>
      <FlowsDetailContent params={params} />
    </AuthGuard>
  )
}
