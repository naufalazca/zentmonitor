"use client"

import {
  Activity,
  CircleAlert,
  RefreshCw,
  Server,
  TrendingDown,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import {
  DayBars,
  EASE_OUT,
  formatDuration,
  Legend,
  SegmentRow,
} from "@/components/availability/day-bars"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { AuthGuard } from "@/components/base/auth-guard"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import {
  IncidentForm,
  toLocalInput,
} from "@/components/incidents/incident-form"
import { useSession } from "@/hooks/use-session"
import {
  browserTimeZone,
  fetchAvailability,
  fetchCorporates,
  fetchTargets,
  type AvailabilityReport,
  type AvailabilitySegment,
  type TargetAvailability,
} from "@/lib/api"

// The page reads one calendar month at a time; offset 0 = current month,
// -1 = previous. A past month ends at that month's last local midnight - the
// data is fixed there, so "now" as the upper bound would be meaningless.
// The backend buckets days in the browser's zone, so grid cells and date
// labels are computed once, server-side.
function monthRange(offset: number) {
  const now = new Date()
  const from = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const end =
    offset === 0
      ? now
      : new Date(now.getFullYear(), now.getMonth() + offset + 1, 1)
  return { from: from.toISOString(), to: end.toISOString() }
}

// ponytail: 6 months fixed - one icmp.up sample/min is tiny per month query,
// so a longer dropdown is only worth it if anyone asks.
function monthOptions(count: number) {
  const now = new Date()
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    return {
      offset: -i,
      label: d.toLocaleDateString("id-ID", { month: "long", year: "numeric" }),
    }
  })
}

type Tone = "up" | "warn" | "down" | "muted"

const toneOf = (status: string): Tone => {
  if (status === "up") return "up"
  if (status === "degraded") return "warn"
  if (status === "down") return "down"
  return "muted"
}

const toneText: Record<Tone, string> = {
  up: "text-success",
  warn: "text-warning",
  down: "text-destructive",
  muted: "text-muted-foreground",
}

const toneDot: Record<Tone, string> = {
  up: "bg-success shadow-[0_0_8px_var(--success)]",
  warn: "bg-warning shadow-[0_0_8px_var(--warning)]",
  down: "bg-destructive shadow-[0_0_8px_var(--destructive)]",
  muted: "bg-muted-foreground/50",
}

// ponytail: entrance is opacity+blur only — zero positional movement, so
// cards never shift the grid mid-load. Swap to slide-in variants if a
// motion-heavy entrance is wanted later.
const cardEntrance = `animate-in fade-in blur-in-4 fill-mode-both duration-700 ${EASE_OUT}`

function statusLabel(status: string) {
  if (status === "up") return "Operasional"
  if (status === "degraded") return "Terganggu sebagian"
  if (status === "down") return "Gangguan"
  return "Tanpa data"
}

// useCountUp eases a number from 0 to target over ~0.8s; it jumps straight to
// the value under reduced motion so vestibular users get the final state
// immediately. Lazy state init seeds 0/target per motion preference; the raf
// loop also collapses to the target when target is 0 (progress 0/0).
function useCountUp(target: number, duration = 800) {
  const [value, setValue] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ? target : 0
  )
  useEffect(() => {
    if (target === 0) return
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const progress = Math.min((now - start) / duration, 1)
      setValue(target * (1 - Math.pow(1 - progress, 3)))
      if (progress < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration])
  return value
}

function CountUp({
  value,
  decimals = 2,
  suffix = "",
}: {
  value: number
  decimals?: number
  suffix?: string
}) {
  const display = useCountUp(value)
  return (
    <>
      {display.toFixed(decimals)}
      {suffix}
    </>
  )
}

// StatTile is one metric in the overview strip; `accent` is the hairline on
// the top edge that colour-codes the metric without relying on it alone.
function StatTile({
  accent,
  children,
  delay,
  hint,
  icon,
  label,
}: {
  accent: string
  children: React.ReactNode
  delay: number
  hint?: string
  icon: React.ReactNode
  label: string
}) {
  return (
    <div
      className={`relative animate-in overflow-hidden border-2 border-border bg-card shadow-brutal p-4 duration-500 fill-mode-both fade-in slide-in-from-bottom-3 ${EASE_OUT}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-1.5 ${accent}`}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-[11px] tracking-widest text-muted-foreground uppercase">
          {label}
        </p>
        <span aria-hidden="true" className="text-muted-foreground/70">
          {icon}
        </span>
      </div>
      <p className="mt-2 font-heading text-3xl leading-none tracking-tight tabular-nums">
        {children}
      </p>
      {hint ? (
        <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}

// OutageList shows the individual down spans that overlap today, with the RFO
// the backend joined onto them. Data gaps are not outages, so they aren't
// listed here at all.
function OutageList({
  row,
  editable,
  onRecord,
}: {
  row: TargetAvailability
  editable: boolean
  onRecord: (segment: AvailabilitySegment) => void
}) {
  // Historical log: every down span of the selected month. This is the main
  // history panel of the selected device, so it always renders - the zero
  // case gets an explicit empty state, not silence.
  const now = new Date()
  const dayStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const dayEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  const down = row.segments.filter((segment) => segment.status === "down")
  return (
    <div className="mt-3 border-t-2 border-border pt-3">
      <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Log gangguan ({down.length} kejadian)
      </p>
      {down.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Tidak ada gangguan tercatat pada bulan ini.
        </p>
      ) : (
      <ul className="space-y-1.5">
        {down.map((segment, index) => (
          <SegmentRow
            dayEnd={dayEnd}
            dayStart={dayStart}
            editable={editable}
            index={index}
            key={`${segment.start}-${segment.end}`}
            onRecord={onRecord}
            segment={segment}
          />
        ))}
      </ul>
      )}
    </div>
  )
}

function DeviceCard({
  row,
  editable,
  onRecord,
  index,
}: {
  row: TargetAvailability
  editable: boolean
  onRecord: (row: TargetAvailability, segment: AvailabilitySegment) => void
  index: number
}) {
  const tone = toneOf(row.current_status)
  return (
    <div
      className={`group relative border-2 bg-card px-4 py-3.5 shadow-brutal transition-[transform,box-shadow] duration-150 hover:-translate-y-0.5 ${
        tone === "down"
          ? "border-destructive"
          : "border-border"
      } ${cardEntrance}`}
      style={{ animationDelay: `${Math.min(index * 40, 320)}ms` }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
        <div className="flex min-w-0 items-center gap-3 sm:w-56 sm:shrink-0">
          {tone === "down" ? (
            <span className="relative flex size-2.5 shrink-0">
              <span
                aria-hidden="true"
                className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-60"
              />
              <span
                aria-hidden="true"
                className={`relative inline-flex size-2.5 rounded-none ${toneDot.down}`}
              />
            </span>
          ) : (
            <span
              aria-hidden="true"
              className={`size-2.5 shrink-0 rounded-none ${toneDot[tone]}`}
            />
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{row.name}</p>
            <p className="truncate font-mono text-[11px] text-muted-foreground">
              {row.host || "—"}
            </p>
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <DayBars
            editable={editable}
            onRecord={(segment) => onRecord(row, segment)}
            row={row}
          />
          <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <div className="flex items-baseline gap-1.5">
              <dt className="text-muted-foreground">Down</dt>
              <dd className="font-mono font-medium text-destructive tabular-nums">
                {formatDuration(row.down_seconds)}
              </dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-muted-foreground">Up</dt>
              <dd className="font-mono font-medium text-success tabular-nums">
                {formatDuration(row.up_seconds)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="flex items-baseline justify-between gap-3 sm:w-32 sm:shrink-0 sm:flex-col sm:items-end">
          {row.observed_seconds === 0 ? (
            <>
              <p className="text-sm leading-none font-medium text-muted-foreground">
                Tidak ada data
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Tidak ada sampel polling terekam
              </p>
            </>
          ) : (
            <>
              <p
                className={`font-heading text-2xl leading-none tabular-nums ${toneText[tone]}`}
              >
                {row.uptime_pct === null ? (
                  "—"
                ) : (
                  <CountUp suffix="%" value={row.uptime_pct} />
                )}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {statusLabel(row.current_status)}
              </p>
            </>
          )}
        </div>
      </div>

      <OutageList
        editable={editable}
        onRecord={(segment) => onRecord(row, segment)}
        row={row}
      />
    </div>
  )
}

type Prefill = {
  targetId: string
  startedAt: string
  endedAt: string
}

function AvailabilityContent() {
  const [report, setReport] = useState<AvailabilityReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [prefill, setPrefill] = useState<Prefill | null>(null)
  // 0 = current month, -1 = previous, and so on. History goes back 6 months.
  const [monthOffset, setMonthOffset] = useState(0)
  // History card shows one device; null = first device once data arrives.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Group filter: "all", "none" (devices without a corporate), or a corporate
  // id. Corporates come from /api/corporates; each target's corporate_id is
  // joined from /api/targets because availability does not carry it.
  const [group, setGroup] = useState("all")
  const [corporateNames, setCorporateNames] = useState<Record<string, string>>(
    {}
  )
  const [targetGroup, setTargetGroup] = useState<Record<string, string>>({})
  const fetching = useRef(false)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setError("")
    try {
      setReport(
        await fetchAvailability({
          ...monthRange(monthOffset),
          tz: browserTimeZone(),
        })
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [monthOffset])

  useEffect(() => {
    // setLoading runs inside the timer, not the effect body, to keep the
    // synchronous-setState lint rule happy.
    const timer = window.setTimeout(() => {
      setLoading(true)
      void load()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  // Group metadata loads once; a client role gets 403 on /api/corporates, so a
  // failure falls back to an empty map (picker then only offers "Semua").
  useEffect(() => {
    let alive = true
    void (async () => {
      const [corps, targets] = await Promise.all([
        fetchCorporates().catch(() => []),
        fetchTargets().catch(() => []),
      ])
      if (!alive) return
      setCorporateNames(
        Object.fromEntries(corps.map((c) => [c.id, c.name] as const))
      )
      setTargetGroup(
        Object.fromEntries(
          targets
            .filter((t) => t.corporate_id)
            .map((t) => [t.id, t.corporate_id as string] as const)
        )
      )
    })()
    return () => {
      alive = false
    }
  }, [])

  const devices = report?.devices ?? []
  const months = monthOptions(6)
  const monthLabel = months.find((m) => m.offset === monthOffset)?.label ?? "—"
  const groupOptions = Object.entries(corporateNames)
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const inGroup = (targetId: string) => {
    if (group === "all") return true
    const g = targetGroup[targetId]
    if (group === "none") return !g
    return g === group
  }
  const filtered = devices.filter((d) => inGroup(d.target_id))
  const selected =
    filtered.find((d) => d.target_id === selectedId) ?? filtered[0] ?? null
  // Stat cards follow the selected device, not the global report total —
  // the picker above them is the scope the user chose to look at.
  const total = selected
    ? {
        ...selected,
        downtime_pct: null,
      }
    : undefined
  const downEvents = selected
    ? selected.segments.filter((s) => s.status === "down").length
    : 0

  const record = (row: TargetAvailability, segment: AvailabilitySegment) => {
    setPrefill({
      targetId: row.target_id,
      startedAt: toLocalInput(segment.start),
      endedAt: segment.ongoing ? "" : toLocalInput(segment.end),
    })
  }

  return (
    <PageLayout>
      <PageHeader
        actions={
          <>
            <select
              aria-label="Pilih bulan"
              className="cursor-pointer border-2 border-border bg-card px-2 py-1.5 text-sm shadow-brutal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onChange={(e) => setMonthOffset(Number(e.target.value))}
              value={monthOffset}
            >
              {months.map((m) => (
                <option key={m.offset} value={m.offset}>
                  {m.label}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw
                className={loading ? "size-4 animate-spin" : "size-4"}
              />
              Muat ulang
            </Button>
          </>
        }
        description={`Ketersediaan per device untuk bulan terpilih, dihitung dari sampel polling icmp.up · zona waktu ${browserTimeZone()}.`}
        title="Ketersediaan"
      />
      {error ? <Alert variant="destructive">{error}</Alert> : null}

      <Dialog
        open={prefill !== null}
        onOpenChange={(next) => !next && setPrefill(null)}
      >
        <DialogContent className="max-h-[90vh] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-lg tracking-tight">
              Catat RFO
            </DialogTitle>
            <DialogDescription>
              Lengkapi penyebab gangguan untuk rentang yang sudah terdeteksi
              otomatis.
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-1 max-h-[64vh] overflow-y-auto px-1">
            {prefill ? (
              <IncidentForm
                targetId={prefill.targetId}
                preFill={{
                  startedAt: prefill.startedAt,
                  endedAt: prefill.endedAt,
                }}
                onCancel={() => setPrefill(null)}
                onSaved={() => {
                  setPrefill(null)
                  void load()
                }}
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {loading ? (
        <div aria-busy="true" className="mx-auto w-full max-w-6xl space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                className="h-[92px] animate-pulse border-2 border-border bg-card shadow-brutal/50"
                key={i}
              />
            ))}
          </div>
          <div className="space-y-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div
                className="h-32 animate-pulse border-2 border-border bg-card shadow-brutal/50"
                key={i}
              />
            ))}
          </div>
          <p className="sr-only">Memuat ketersediaan…</p>
        </div>
      ) : devices.length === 0 ? (
        <div
          className={`mx-auto w-full max-w-6xl rounded-none border-2 border-dashed border-border bg-card p-10 text-center ${cardEntrance}`}
        >
          <Server
            aria-hidden="true"
            className="mx-auto size-8 text-muted-foreground/60"
          />
          <p className="mt-3 font-medium">Belum ada device</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Tidak ada device dalam cakupan saat ini.
          </p>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-6xl space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile
              accent="bg-gradient-to-r from-success/70 via-success/20 to-transparent"
              delay={0}
              hint={
                total && total.observed_seconds > 0
                  ? `cakupan sampel ${total.coverage_pct.toFixed(1)}%`
                  : undefined
              }
              icon={<Activity className="size-3.5" />}
              label="Uptime device"
            >
              {total?.uptime_pct == null ? (
                "—"
              ) : (
                <CountUp suffix="%" value={total.uptime_pct} />
              )}
            </StatTile>
            <StatTile
              accent="bg-gradient-to-r from-destructive/70 via-destructive/20 to-transparent"
              delay={60}
              hint={
                total
                  ? `dari ${formatDuration(total.observed_seconds)} observasi`
                  : undefined
              }
              icon={<TrendingDown className="size-3.5" />}
              label="Down device"
            >
              {formatDuration(total?.down_seconds ?? 0)}
            </StatTile>
            <StatTile
              accent="bg-gradient-to-r from-warning/70 via-warning/20 to-transparent"
              delay={120}
              hint="rentang down terdeteksi otomatis"
              icon={<CircleAlert className="size-3.5" />}
              label="Kejadian down"
            >
              <CountUp decimals={0} value={downEvents} />
            </StatTile>
            <StatTile
              accent="bg-gradient-to-r from-primary/70 via-primary/20 to-transparent"
              delay={180}
              hint={`${monthLabel} · ${report?.days.length ?? 0} hari`}
              icon={<Server className="size-3.5" />}
              label="Device"
            >
              {filtered.length}
            </StatTile>
          </div>

          <div
            className={`flex animate-in flex-wrap items-center justify-between gap-3 pt-1 duration-500 fill-mode-both fade-in ${EASE_OUT}`}
            style={{ animationDelay: "240ms" }}
          >
            <Legend />
          </div>

          {/* History is one device at a time: a picker above a single card.
              A full list of cards was too long once the log moved in. */}
          <div
            className={`flex animate-in flex-wrap items-center gap-3 duration-500 fill-mode-both fade-in ${EASE_OUT}`}
            style={{ animationDelay: "300ms" }}
          >
            <label
              className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              htmlFor="group-picker"
            >
              Group
            </label>
            <select
              aria-label="Pilih group"
              className="max-w-full cursor-pointer truncate border-2 border-border bg-card px-2 py-1.5 text-sm shadow-brutal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              id="group-picker"
              onChange={(e) => {
                setGroup(e.target.value)
                setSelectedId(null)
              }}
              value={group}
            >
              <option value="all">Semua group</option>
              <option value="none">Tanpa group</option>
              {groupOptions.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <label
              className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
              htmlFor="device-history-picker"
            >
              Device
            </label>
            <select
              aria-label="Pilih device"
              className="max-w-full cursor-pointer truncate border-2 border-border bg-card px-2 py-1.5 text-sm shadow-brutal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              id="device-history-picker"
              onChange={(e) => setSelectedId(e.target.value)}
              value={selectedId ?? ""}
            >
              {filtered.map((d) => (
                <option key={d.target_id} value={d.target_id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          {!selected ? (
            <p className="text-sm text-muted-foreground">
              Tidak ada device pada group ini.
            </p>
          ) : null}

          {selected ? (
            <DeviceCard
              editable={editable}
              index={0}
              key={selected.target_id}
              onRecord={record}
              row={selected}
            />
          ) : null}
        </div>
      )}
    </PageLayout>
  )
}

export default function AvailabilityPage() {
  return (
    <AuthGuard>
      <AvailabilityContent />
    </AuthGuard>
  )
}
