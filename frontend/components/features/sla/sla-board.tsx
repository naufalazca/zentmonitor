"use client"

import {
  Activity,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  X,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { PageHeader } from "@/components/layout/page-layout"
import { BarStamp, PanelBar } from "@/components/layout/panel"
import { Alert } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingState } from "@/components/ui/spinner"
import { useSession } from "@/hooks/use-session"
import {
  browserTimeZone,
  fetchIncidents,
  fetchSLA,
  updateSLASettings,
  type Incident,
  type SLAReport,
  type SLAStatus,
  type SLASettings,
} from "@/lib/api"
import { monthOptions, monthRange } from "@/components/features/availability/availability-utils"
import { cn } from "@/lib/utils"

import {
  SLADeviceTable,
  buildIncidentSpans,
  type SLAIncidentSpan,
} from "./sla-device-table"
import {
  SOF_ORDER,
  formatDuration,
  formatDurationShort,
  formatPct,
  sofColor,
  sofIncluded,
  sofLabel,
  statusLabel,
  type SoFKey,
} from "./sla-format"

type Filter = "all" | SLAStatus

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Semua" },
  { value: "ok", label: "Memenuhi" },
  { value: "breach", label: "Melanggar" },
  { value: "nodata", label: "Tanpa data" },
]

const DAILY_LEGEND = [
  { className: "bg-uptime-best", label: "95–100%" },
  { className: "bg-uptime-good", label: "90–95%" },
  { className: "bg-uptime-mid", label: "80–90%" },
  { className: "bg-uptime-low", label: "40–80%" },
  { className: "bg-uptime-crit", label: "< 40%" },
]

function formatWhen(iso: string): string {
  return `${new Date(iso).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })} WIB`
}

function severityRank(status: SLAStatus): number {
  if (status === "breach") return 0
  if (status === "ok") return 1
  return 2
}

export function SlaBoard() {
  const [monthOffset, setMonthOffset] = useState(0)
  const [report, setReport] = useState<SLAReport | null>(null)
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [search, setSearch] = useState("")
  const [openId, setOpenId] = useState<string | null>(null)
  const [policyOpen, setPolicyOpen] = useState(false)
  const requestId = useRef(0)
  const session = useSession()
  const canEditPolicy = session?.role === "superadmin"
  // Same audience as Insiden: SoF/RFO is manager+ data.
  const allowed =
    !session || session.role === "superadmin" || session.role === "manager"
  const months = useMemo(() => monthOptions(6), [])
  const timezone = useMemo(() => browserTimeZone(), [])

  const load = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    setError("")
    const range = monthRange(monthOffset)
    try {
      const [sla, inc] = await Promise.all([
        fetchSLA({ ...range, tz: timezone }),
        fetchIncidents(range).catch(() => [] as Incident[]),
      ])
      if (requestId.current !== id) return
      setReport(sla)
      setIncidents(inc)
    } catch (caught) {
      if (requestId.current !== id) return
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      if (requestId.current === id) setLoading(false)
    }
  }, [monthOffset, timezone])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const fromMs = report ? new Date(report.from).getTime() : 0
  const toMs = report ? new Date(report.to).getTime() : 0

  const spansByTarget = useMemo(
    () => buildIncidentSpans(incidents, fromMs, toMs),
    [incidents, fromMs, toMs]
  )

  const sortedDevices = useMemo(() => {
    if (!report) return []
    return [...report.devices].sort((a, b) => {
      const rank = severityRank(a.status) - severityRank(b.status)
      if (rank !== 0) return rank
      const au = a.uptime_pct ?? Number.POSITIVE_INFINITY
      const bu = b.uptime_pct ?? Number.POSITIVE_INFINITY
      if (au !== bu) return au - bu
      return a.name.localeCompare(b.name)
    })
  }, [report])

  const counts = useMemo(
    () => ({
      all: sortedDevices.length,
      ok: sortedDevices.filter((d) => d.status === "ok").length,
      breach: sortedDevices.filter((d) => d.status === "breach").length,
      nodata: sortedDevices.filter((d) => d.status === "nodata").length,
    }),
    [sortedDevices]
  )

  const filteredDevices = useMemo(() => {
    const query = search.trim().toLowerCase()
    return sortedDevices.filter((device) => {
      if (filter !== "all" && device.status !== filter) return false
      if (!query) return true
      return `${device.name} ${device.host}`.toLowerCase().includes(query)
    })
  }, [filter, search, sortedDevices])

  const fleetSoF = useMemo(() => {
    const totals: Record<SoFKey, number> = {
      kita: 0,
      vendor: 0,
      pelanggan: 0,
      uncategorized: 0,
    }
    for (const device of report?.devices ?? []) {
      for (const key of SOF_ORDER) {
        totals[key] += device.sof_breakdown[key] ?? 0
      }
    }
    return totals
  }, [report])

  const topIncidents = useMemo(() => {
    const all: SLAIncidentSpan[] = []
    for (const list of spansByTarget.values()) all.push(...list)
    return all.sort((a, b) => b.durationSeconds - a.durationSeconds).slice(0, 7)
  }, [spansByTarget])

  const deviceNames = useMemo(
    () => new Map((report?.devices ?? []).map((d) => [d.target_id, d.name])),
    [report]
  )

  const noSoFCount = useMemo(
    () => incidents.filter((item) => !item.sof).length,
    [incidents]
  )

  if (!allowed) {
    return (
      <div className="border-2 border-border bg-card p-8 text-center text-sm text-muted-foreground shadow-brutal">
        Hanya manager dan superadmin yang dapat mengakses SLA.
      </div>
    )
  }

  const monthsByOffset = new Map(months.map((m) => [m.offset, m.label]))
  const monthLabel = monthsByOffset.get(monthOffset) ?? "—"
  const newestOffset = months[0]?.offset ?? 0
  const oldestOffset = months[months.length - 1]?.offset ?? 0

  const total = report?.total
  const targetPct = report?.target_pct ?? 99.5
  const below = total?.status === "breach"
  const delta =
    total?.uptime_pct === null || total?.uptime_pct === undefined
      ? null
      : total.uptime_pct - targetPct
  const allowedDown = total
    ? Math.round(total.observed_seconds * (1 - targetPct / 100))
    : 0
  const overDown =
    total && total.down_seconds > allowedDown
      ? total.down_seconds - allowedDown
      : 0
  const fleetSoFTotal = SOF_ORDER.reduce(
    (sum, key) => sum + fleetSoF[key],
    0
  )
  const observedDays = total ? Math.floor(total.observed_seconds / 86400) : 0

  return (
    <>
      <PageHeader
        actions={
          <>
            <Button
              aria-label="Bulan sebelumnya"
              size="icon"
              variant="outline"
              disabled={monthOffset <= oldestOffset}
              onClick={() => setMonthOffset((v) => Math.max(oldestOffset, v - 1))}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <div className="inline-flex h-9 min-w-36 items-center justify-center border-2 border-border bg-card px-3 font-mono text-xs font-bold tracking-wide uppercase shadow-brutal-sm">
              {monthLabel}
            </div>
            <Button
              aria-label="Bulan berikutnya"
              size="icon"
              variant="outline"
              disabled={monthOffset >= newestOffset}
              onClick={() => setMonthOffset((v) => Math.min(newestOffset, v + 1))}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
            <Button variant="outline" onClick={() => setPolicyOpen(true)}>
              <SlidersHorizontal aria-hidden="true" />
              Target &amp; kebijakan
            </Button>
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              <RefreshCw
                aria-hidden="true"
                className={cn(loading && "animate-spin")}
              />
              Muat ulang
            </Button>
          </>
        }
        description="Ketersediaan layanan per perangkat dari waktu down yang dihitung menurut kebijakan SoF."
        title="SLA"
      />

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {loading && !report ? (
        <LoadingState label="Memuat laporan SLA…" />
      ) : report && total ? (
        <>
          <section
            aria-label="Ringkasan SLA gabungan"
            className="grid overflow-hidden border-2 border-border bg-card shadow-brutal-lg lg:grid-cols-[minmax(0,7fr)_minmax(280px,5fr)]"
          >
            <div className="min-w-0 p-5 sm:p-7 lg:p-8">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-2 border-2 border-border bg-tone-yellow px-2.5 py-1 font-mono text-[11px] font-bold tracking-wider text-tone-ink uppercase shadow-brutal-sm">
                  <Target aria-hidden="true" className="size-3.5" />
                  SLA gabungan
                </span>
                <Badge
                  className="border-border"
                  variant={below ? "destructive" : "success"}
                >
                  {below ? "Di bawah target" : "Memenuhi target"}
                </Badge>
              </div>

              <div className="mt-7 flex min-h-24 items-end gap-3 sm:min-h-32">
                <p className="font-sans text-[clamp(4.5rem,10vw,8rem)] leading-[0.8] font-semibold tracking-[-0.065em] tabular-nums">
                  {formatPct(total.uptime_pct)}
                  <span className="ml-1 text-[0.35em] tracking-normal">%</span>
                </p>
              </div>

              <div className="mt-5 flex flex-col gap-2.5 font-mono text-xs">
                <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
                  <span className="font-bold tracking-[0.12em] text-muted-foreground uppercase">
                    Target
                  </span>
                  <span className="font-bold tabular-nums">
                    {formatPct(targetPct)}%
                  </span>
                  <span className="font-bold tracking-[0.12em] text-muted-foreground uppercase">
                    Selisih
                  </span>
                  <span
                    className={cn(
                      "font-bold tabular-nums",
                      delta !== null && delta < 0
                        ? "text-destructive"
                        : "text-success"
                    )}
                  >
                    {delta === null
                      ? "—"
                      : `${delta > 0 ? "+" : ""}${formatPct(delta)} poin`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                  <span className="font-bold tracking-[0.12em] text-muted-foreground uppercase">
                    Batas downtime
                  </span>
                  <span className="font-bold tabular-nums">
                    {formatDuration(allowedDown)}
                  </span>
                  <span className="font-bold tracking-[0.12em] text-muted-foreground uppercase">
                    Terpakai
                  </span>
                  <span className="font-bold tabular-nums">
                    {formatDuration(total.down_seconds)}
                  </span>
                  {overDown > 0 ? (
                    <Badge className="border-border bg-tone-coral text-tone-ink">
                      Kelebihan {formatDuration(overDown)}
                    </Badge>
                  ) : null}
                </div>
                <div>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-muted-foreground">
                      Cakupan sampel periode
                    </span>
                    <span className="font-bold tabular-nums">
                      {total.coverage_pct.toFixed(2)}%
                    </span>
                  </div>
                  <div
                    aria-label="Cakupan sampel"
                    aria-valuemax={100}
                    aria-valuemin={0}
                    aria-valuenow={total.coverage_pct}
                    className="mt-1.5 h-2.5 overflow-hidden border border-border bg-muted"
                    role="meter"
                  >
                    <div
                      className="h-full bg-primary"
                      style={{
                        width: `${Math.max(0, Math.min(100, total.coverage_pct))}%`,
                      }}
                    />
                  </div>
                  <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                    Dihitung dari {observedDays} hari-perangkat teramati, bukan{" "}
                    {report.devices.length} × jumlah hari penuh.
                  </p>
                </div>
              </div>
            </div>

            <dl className="grid border-t-2 border-border sm:grid-cols-3 lg:grid-cols-1 lg:border-t-0 lg:border-l-2">
              {[
                {
                  label: "Perangkat memenuhi",
                  value: counts.ok,
                  total: counts.all,
                  dot: "bg-uptime-best",
                  hint: `uptime ≥ target ${formatPct(targetPct)}%`,
                },
                {
                  label: "Perangkat melanggar",
                  value: counts.breach,
                  total: null,
                  dot: "bg-destructive",
                  hint:
                    sortedDevices[0] && sortedDevices[0].status === "breach"
                      ? `terburuk: ${sortedDevices[0].name} · ${formatPct(sortedDevices[0].uptime_pct)}%`
                      : "semua di atas target",
                },
                {
                  label: "Tanpa data cukup",
                  value: counts.nodata,
                  total: null,
                  dot: "bg-muted-foreground",
                  hint: `cakupan sampel < ${report.min_coverage_pct}%`,
                },
              ].map((item) => (
                <div
                  className="flex flex-col gap-1 border-t-2 border-border p-4 first:border-t-0 sm:border-t-0 sm:border-l-2 sm:first:border-l-0 lg:border-t-2 lg:border-l-0 lg:first:border-t-0"
                  key={item.label}
                >
                  <dt className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 shrink-0", item.dot)}
                    />
                    {item.label}
                  </dt>
                  <dd className="font-mono text-2xl leading-none font-bold tabular-nums">
                    {item.value}
                    {item.total !== null ? (
                      <span className="text-xs font-medium text-muted-foreground">
                        {" "}
                        / {item.total}
                      </span>
                    ) : null}
                  </dd>
                  <dd className="font-mono text-[10px] break-words text-muted-foreground">
                    {item.hint}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section
            aria-label="Ringkasan downtime dan insiden"
            className="grid grid-cols-2 border-2 border-border bg-card shadow-brutal lg:grid-cols-4"
          >
            <div className="flex flex-col gap-1 bg-tone-coral p-4 text-tone-ink">
              <span className="font-mono text-[10px] font-bold tracking-[0.12em] uppercase opacity-80">
                Downtime dihitung
              </span>
              <span className="font-mono text-2xl leading-none font-bold tabular-nums">
                {formatDurationShort(total.down_seconds)}
              </span>
              <span className="font-mono text-[10px] opacity-80">
                {formatDuration(total.down_seconds)} · masuk penalti SLA
              </span>
            </div>
            <div className="flex flex-col gap-1 border-l-2 border-border p-4">
              <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                Dikecualikan (non-SLA)
              </span>
              <span className="font-mono text-2xl leading-none font-bold tabular-nums">
                {formatDurationShort(total.excluded_down_seconds)}
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {formatDuration(total.excluded_down_seconds)} · pelanggan
              </span>
            </div>
            <div className="flex flex-col gap-1 border-t-2 border-border p-4 lg:border-t-0 lg:border-l-2">
              <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                Insiden tercatat
              </span>
              <span className="font-mono text-2xl leading-none font-bold tabular-nums">
                {incidents.length}
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                RFO manual, {monthLabel.toLowerCase()}
              </span>
            </div>
            <div className="flex flex-col gap-1 border-t-2 border-l-2 border-border bg-tone-yellow p-4 text-tone-ink lg:border-t-0">
              <span className="font-mono text-[10px] font-bold tracking-[0.12em] uppercase opacity-80">
                Belum ada SoF
              </span>
              <span className="font-mono text-2xl leading-none font-bold tabular-nums">
                {noSoFCount}
              </span>
              <span className="font-mono text-[10px] opacity-80">
                dihitung sebagai “tanpa kategori”
              </span>
            </div>
          </section>

          <section aria-label="SLA per perangkat">
            <div className="overflow-hidden border-2 border-border bg-card shadow-brutal">
              <PanelBar
                actions={
                  <BarStamp>
                    {filteredDevices.length} perangkat ·{" "}
                    {formatDuration(
                      filteredDevices.reduce(
                        (sum, d) => sum + d.down_seconds,
                        0
                      )
                    )}{" "}
                    dihitung
                  </BarStamp>
                }
                index="01"
                meta={`${monthLabel} · urut terburuk dulu · klik baris untuk rincian`}
                title="SLA per perangkat"
              />
              <div className="flex flex-col gap-3.5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div
                    aria-label="Filter status SLA"
                    className="inline-flex flex-wrap items-center gap-1 border-2 border-border bg-card p-1 shadow-brutal-sm"
                    role="tablist"
                  >
                    {FILTERS.map((tab) => {
                      const active = filter === tab.value
                      return (
                        <button
                          aria-selected={active}
                          className={cn(
                            "flex h-7 cursor-pointer items-center gap-1.5 rounded-none border-2 border-transparent px-3 font-mono text-xs font-bold uppercase transition-colors",
                            active
                              ? "border-border bg-primary text-primary-foreground shadow-brutal-sm"
                              : "text-muted-foreground hover:border-border hover:text-foreground"
                          )}
                          key={tab.value}
                          onClick={() => setFilter(tab.value)}
                          role="tab"
                          type="button"
                        >
                          {tab.label}
                          <span className="font-mono text-[11px] tabular-nums opacity-80">
                            {counts[tab.value]}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="relative w-full sm:w-72">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      aria-label="Cari perangkat"
                      className="h-9 pr-8 pl-9"
                      placeholder="Cari device atau IP…"
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                    {search ? (
                      <button
                        aria-label="Hapus pencarian"
                        className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer p-1 text-muted-foreground hover:text-foreground"
                        onClick={() => setSearch("")}
                        type="button"
                      >
                        <X aria-hidden="true" className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {filteredDevices.length === 0 ? (
                  <div className="px-6 py-10 text-center font-mono text-xs text-muted-foreground">
                    Tidak ada perangkat yang cocok dengan filter ini.
                  </div>
                ) : (
                  <div className={cn("transition-opacity", loading && "opacity-60")}>
                    <SLADeviceTable
                      devices={filteredDevices}
                      openId={openId}
                      spansByTarget={spansByTarget}
                      onToggle={(id) =>
                        setOpenId((current) => (current === id ? null : id))
                      }
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 font-mono text-[10px] text-muted-foreground">
                  <span>Harian:</span>
                  {DAILY_LEGEND.map((item) => (
                    <span className="inline-flex items-center gap-1.5" key={item.label}>
                      <span
                        aria-hidden="true"
                        className={cn("inline-block h-[18px] w-[5px]", item.className)}
                      />
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <div className="grid items-start gap-8 lg:grid-cols-2">
            <section aria-label="Komposisi downtime">
              <div className="overflow-hidden border-2 border-border bg-card shadow-brutal">
                <PanelBar
                  actions={<BarStamp>{formatDurationShort(fleetSoFTotal)} total</BarStamp>}
                  index="02"
                  title="Komposisi downtime"
                />
                <div className="p-4">
                  <div className="flex h-[34px] overflow-hidden border-2 border-border bg-muted">
                    {SOF_ORDER.filter((key) => fleetSoF[key] > 0).map((key) => (
                      <span
                        className="block h-full"
                        key={key}
                        style={{
                          width: `${((fleetSoF[key] / (fleetSoFTotal || 1)) * 100).toFixed(2)}%`,
                          background: sofColor(key),
                          opacity: sofIncluded(key) ? 1 : 0.55,
                        }}
                        title={`${sofLabel(key)}: ${formatDuration(fleetSoF[key])}`}
                      />
                    ))}
                  </div>
                  <div className="mt-3.5 flex flex-col gap-2">
                    {SOF_ORDER.filter((key) => fleetSoF[key] > 0).map((key) => (
                      <div
                        className="grid grid-cols-[12px_minmax(0,1fr)_auto_auto] items-center gap-2.5 font-mono text-[11px]"
                        key={key}
                      >
                        <span
                          aria-hidden="true"
                          className="size-3 border border-border"
                          style={{
                            background: sofColor(key),
                            opacity: sofIncluded(key) ? 1 : 0.55,
                          }}
                        />
                        <span className="flex flex-wrap items-center gap-1.5">
                          {sofLabel(key)}
                          <Badge
                            className="px-1.5 text-[9px]"
                            variant={sofIncluded(key) ? "outline" : "muted"}
                          >
                            {sofIncluded(key) ? "Dihitung" : "Dikecualikan"}
                          </Badge>
                        </span>
                        <span className="font-bold tabular-nums">
                          {formatDurationShort(fleetSoF[key])}
                        </span>
                        <span className="min-w-11 text-right tabular-nums text-muted-foreground">
                          {((fleetSoF[key] / (fleetSoFTotal || 1)) * 100).toFixed(1)}%
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3.5 border-2 border-dashed border-border/50 bg-background px-3 py-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
                    <span className="font-bold text-foreground">
                      {noSoFCount} dari {incidents.length} insiden
                    </span>{" "}
                    belum diberi SoF (Segment of Fault), jadi downtime-nya masuk{" "}
                    <span className="font-bold text-foreground">tanpa kategori</span>{" "}
                    dan tetap dihitung ke SLA. Mengisi SoF di halaman Insiden (kita
                    / vendor / pelanggan) langsung memindahkan porsi downtime antar
                    kolom ini.
                  </p>
                </div>
              </div>
            </section>

            <section aria-label="Insiden terpanjang">
              <div className="overflow-hidden border-2 border-border bg-card shadow-brutal">
                <PanelBar
                  actions={<BarStamp>{monthLabel} · top 7</BarStamp>}
                  index="03"
                  title="Insiden terpanjang"
                />
                <div className="p-4">
                  {topIncidents.length === 0 ? (
                    <p className="px-2 py-6 text-center font-mono text-[11px] text-muted-foreground">
                      Belum ada insiden tercatat pada periode ini.
                    </p>
                  ) : (
                    <div>
                      {topIncidents.map((span) => (
                        <div
                          className="flex items-baseline gap-3 border-b border-dashed border-border/40 py-2 last:border-b-0"
                          key={span.key}
                        >
                          <span className="min-w-24 font-mono text-xs font-bold tabular-nums">
                            {formatDurationShort(span.durationSeconds)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold break-words">
                              {span.rfo}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                              {deviceNames.get(span.targetId) ?? "—"} ·{" "}
                              {formatWhen(span.startedAt)}
                              {span.endedAt
                                ? ` → ${formatWhen(span.endedAt)}`
                                : " → berlangsung"}
                            </div>
                          </div>
                          <Badge
                            className="shrink-0 px-1.5 text-[9px]"
                            variant={span.sof ? "info" : "muted"}
                          >
                            {span.sof === "kita"
                              ? "Kita"
                              : span.sof === "vendor"
                                ? "Vendor"
                                : span.sof === "pelanggan"
                                  ? "Pelanggan"
                                  : "Tanpa SoF"}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="mt-3 font-mono text-[11px] text-muted-foreground">
                    Durasi dihitung dari catatan RFO (insiden manual), dipotong ke
                    periode bulan. Insiden tanpa SoF tampil abu dan tetap dihitung
                    ke SLA.
                  </p>
                </div>
              </div>
            </section>
          </div>

          <section
            aria-label="Cara perhitungan SLA"
            className="grid overflow-hidden border-2 border-border bg-card shadow-brutal md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"
          >
            <div className="min-w-0 p-4 sm:p-5">
              <p className="mb-2.5 font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                Cara hitung
              </p>
              <div className="font-mono text-xs leading-relaxed">
                SLA = (waktu teramati − downtime dihitung) / waktu teramati
                <br />
                <span className="text-muted-foreground">
                  waktu teramati = total sampel polling pada periode (bukan 24 jam ×
                  jumlah hari)
                </span>
                <br />
                <span className="text-muted-foreground">
                  status “tanpa data” bila cakupan sampel &lt;{" "}
                  {report.min_coverage_pct}% — angka SLA tidak diklaim
                </span>
              </div>
            </div>
            <div className="min-w-0 border-t-2 border-border p-4 sm:p-5 md:border-t-0 md:border-l-2">
              <p className="mb-2.5 font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
                Kebijakan SoF aktif
              </p>
              {report.sla_policy ? (
                <div className="flex flex-wrap gap-2">
                  <SoFChip counted={report.sla_policy.count_kita} label="Kita" />
                  <SoFChip
                    counted={report.sla_policy.count_vendor}
                    label="Vendor"
                  />
                  <SoFChip
                    counted={report.sla_policy.count_pelanggan}
                    label="Pelanggan"
                  />
                  <SoFChip
                    counted={report.sla_policy.count_unclassified}
                    label="Tanpa kategori"
                  />
                </div>
              ) : null}
              <p className="mt-3 font-mono text-[10px] text-muted-foreground">
                Target global {formatPct(report.target_pct)}% · ubah di Pengaturan →
                SLA
              </p>
            </div>
          </section>
        </>
      ) : null}

      {report ? (
        <PolicyDialog
          canEdit={canEditPolicy}
          open={policyOpen}
          policy={report.sla_policy ?? null}
          targetPct={report.target_pct}
          minCoveragePct={report.min_coverage_pct}
          onOpenChange={setPolicyOpen}
          onSaved={() => {
            setPolicyOpen(false)
            void load()
          }}
        />
      ) : null}
    </>
  )
}

function SoFChip({ counted, label }: { counted: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center border-2 border-border px-2 py-0.5 font-mono text-[11px] font-bold tracking-wide uppercase",
        counted ? "bg-tone-sky text-tone-ink" : "bg-muted text-muted-foreground"
      )}
    >
      {label} · {counted ? "dihitung" : "dikecualikan"}
    </span>
  )
}

function PolicyDialog({
  open,
  canEdit,
  policy,
  targetPct,
  minCoveragePct,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  canEdit: boolean
  policy: SLASettings | null
  targetPct: number
  minCoveragePct: number
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [target, setTarget] = useState(String(targetPct))
  const [minCoverage, setMinCoverage] = useState(String(minCoveragePct))
  const [toggles, setToggles] = useState({
    count_kita: policy?.count_kita ?? true,
    count_vendor: policy?.count_vendor ?? true,
    count_pelanggan: policy?.count_pelanggan ?? false,
    count_unclassified: policy?.count_unclassified ?? true,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open) return
    setTarget(String(targetPct))
    setMinCoverage(String(minCoveragePct))
    setToggles({
      count_kita: policy?.count_kita ?? true,
      count_vendor: policy?.count_vendor ?? true,
      count_pelanggan: policy?.count_pelanggan ?? false,
      count_unclassified: policy?.count_unclassified ?? true,
    })
    setError("")
  }, [open, policy, targetPct, minCoveragePct])

  const save = async () => {
    const targetNum = Number(target.replace(",", "."))
    const coverageNum = Number(minCoverage.replace(",", "."))
    if (!Number.isFinite(targetNum) || targetNum <= 0 || targetNum > 100) {
      setError("Target SLA harus > 0 dan ≤ 100.")
      return
    }
    if (!Number.isFinite(coverageNum) || coverageNum < 0 || coverageNum > 100) {
      setError("Cakupan minimum harus antara 0 dan 100.")
      return
    }
    setSaving(true)
    setError("")
    try {
      await updateSLASettings({
        ...toggles,
        target_pct: targetNum,
        min_coverage_pct: coverageNum,
      })
      onSaved()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Gagal menyimpan")
    } finally {
      setSaving(false)
    }
  }

  const rows: { key: keyof typeof toggles; label: string; hint: string }[] = [
    { key: "count_kita", label: "Kita", hint: "gangguan di sisi jaringan sendiri" },
    { key: "count_vendor", label: "Vendor", hint: "gangguan dari penyedia / mitra" },
    { key: "count_pelanggan", label: "Pelanggan", hint: "gangguan di sisi pelanggan" },
    {
      key: "count_unclassified",
      label: "Tanpa kategori",
      hint: "insiden belum ada SoF / RFO",
    },
  ]

  return (
    <div
      aria-hidden={!open}
      className={cn(
        "fixed inset-0 z-50 flex justify-end bg-black/55",
        open ? "opacity-100" : "pointer-events-none opacity-0"
      )}
      onClick={() => onOpenChange(false)}
    >
      <aside
        aria-label="Target dan kebijakan SLA"
        className={cn(
          "flex h-full w-full max-w-md flex-col border-l-2 border-border bg-card shadow-brutal-lg transition-transform",
          open ? "translate-x-0" : "translate-x-full"
        )}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b-2 border-border px-5 py-4">
          <div>
            <div className="text-sm font-bold">Target &amp; kebijakan SLA</div>
            <div className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
              Pengaturan · superadmin
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            Tutup
          </Button>
        </div>
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
          <div className="grid gap-2">
            <Label htmlFor="sla-target">Target SLA global (%)</Label>
            <Input
              className="max-w-40 font-mono"
              disabled={!canEdit || saving}
              id="sla-target"
              inputMode="decimal"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            />
            <p className="font-mono text-[10px] text-muted-foreground">
              Dipakai semua perangkat yang override-nya kosong. Override per
              perangkat diisi di form device (kolom “Target SLA”).
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="sla-min-coverage">Cakupan sampel minimum (%)</Label>
            <Input
              className="max-w-40 font-mono"
              disabled={!canEdit || saving}
              id="sla-min-coverage"
              inputMode="decimal"
              value={minCoverage}
              onChange={(event) => setMinCoverage(event.target.value)}
            />
            <p className="font-mono text-[10px] text-muted-foreground">
              Di bawah nilai ini perangkat tidak diberi angka SLA (status “tanpa
              data”).
            </p>
          </div>
          <div className="grid gap-2">
            <p className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted-foreground uppercase">
              Downtime yang dihitung ke SLA
            </p>
            {rows.map((row) => (
              <div
                className="flex items-center justify-between gap-3 border-2 border-border bg-background px-3 py-2.5"
                key={row.key}
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{row.label}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {row.hint}
                  </div>
                </div>
                <input
                  aria-label={`Hitung ${row.label} ke SLA`}
                  checked={toggles[row.key]}
                  className="size-5 shrink-0 accent-primary"
                  disabled={!canEdit || saving}
                  type="checkbox"
                  onChange={() =>
                    setToggles((current) => ({
                      ...current,
                      [row.key]: !current[row.key],
                    }))
                  }
                />
              </div>
            ))}
          </div>
          {error ? <Alert variant="destructive">{error}</Alert> : null}
          {!canEdit ? (
            <p className="font-mono text-[10px] text-muted-foreground">
              Hanya superadmin yang dapat mengubah target &amp; kebijakan SLA.
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 border-t-2 border-border px-5 py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button disabled={!canEdit || saving} onClick={() => void save()}>
            {saving ? "Menyimpan…" : "Simpan"}
          </Button>
        </div>
      </aside>
    </div>
  )
}
