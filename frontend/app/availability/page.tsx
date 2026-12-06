"use client"

import {
  Activity,
  CircleAlert,
  RefreshCw,
  Server,
  TrendingDown,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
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
  type AvailabilityDay,
  type AvailabilityReport,
  type AvailabilitySegment,
  type TargetAvailability,
} from "@/lib/api"

// Every device reads the same fixed window: this calendar month, from local
// midnight on the 1st through now. Counting back 30 days would straddle into a
// month the data has no claim on; the backend buckets days in the browser's
// zone, so the grid cells and date labels are computed once, server-side.
function reportRange() {
  const now = new Date()
  return {
    from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(),
    to: now.toISOString(),
  }
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  })
}

function formatDateLong(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day).toLocaleDateString("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
  })
}

// formatDuration renders whole seconds as the largest useful units.
function formatDuration(seconds: number) {
  if (seconds <= 0) return "0 dtk"
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  const parts: string[] = []
  if (days) parts.push(`${days} hari`)
  if (hours) parts.push(`${hours} jam`)
  if (minutes) parts.push(`${minutes} mnt`)
  if (!days && !hours && secs) parts.push(`${secs} dtk`)
  return parts.join(" ")
}

function formatPct(value: number | null) {
  return value === null ? "—" : `${value.toFixed(2)}%`
}

// Segment timestamps are UTC; render them in the browser's zone, matching the
// local dates the backend bucketed.
function formatSegmentTime(value: string) {
  return new Date(value).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  })
}

function segmentWindow(segment: AvailabilitySegment) {
  return `${formatSegmentTime(segment.start)} – ${formatSegmentTime(segment.end)}`
}

// Day buckets and segment dates are already keyed to the browser's local
// calendar; the outage section only reports today, so build the same key.
function localDateKey(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
}

// Seconds of a segment that fall inside [start, end), so a span crossing
// midnight only counts today's share.
function overlapSeconds(
  segment: AvailabilitySegment,
  start: Date,
  end: Date
) {
  const from = Math.max(new Date(segment.start).getTime(), start.getTime())
  const to = Math.min(new Date(segment.end).getTime(), end.getTime())
  return Math.max(0, Math.round((to - from) / 1000))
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

// Day cells are coloured by the day's uptime percentage, not by its on/off
// verdict: one 2-minute blip in a 24 h day is 99.86 %, and painting it the same
// red as a dead day made the strip useless. Five bands, worst to best.
type Band = "crit" | "low" | "mid" | "good" | "best" | "muted"

function pctBand(pct: number | null): Band {
  if (pct === null) return "muted"
  if (pct < 40) return "crit"
  if (pct < 80) return "low"
  if (pct < 90) return "mid"
  if (pct < 95) return "good"
  return "best"
}

// Vertical gradient per band keeps the strip readable on OLED dark surfaces
// while giving each cell depth; the ring on the worst band keeps it legible in
// greyscale and for colorblind vision.
const barTone: Record<Band, string> = {
  crit: "bg-gradient-to-b from-destructive to-destructive/45",
  low: "bg-gradient-to-b from-warning to-warning/45",
  mid: "bg-gradient-to-b from-warning-soft to-warning-soft/45",
  good: "bg-gradient-to-b from-success-deep to-success-deep/45",
  best: "bg-gradient-to-b from-success to-success/45",
  muted: "bg-gradient-to-b from-muted-foreground/30 to-muted-foreground/10",
}

// Shared entrance curve: fast start, gentle settle (ease-out quint).
const EASE_OUT = "ease-[cubic-bezier(0.16,1,0.3,1)]"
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
      className={`relative overflow-hidden rounded-xl border border-border bg-card p-4 animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-500 ${EASE_OUT}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-px ${accent}`}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-[11px] tracking-widest text-muted-foreground uppercase">
          {label}
        </p>
        <span aria-hidden="true" className="text-muted-foreground/70">
          {icon}
        </span>
      </div>
      <p className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
        {children}
      </p>
      {hint ? (
        <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}

// DayBars is the Uptime-Kuma-style strip: one column per local day, coloured by
// the backend's daily verdict. The numbers behind each cell come from the
// response; nothing is recomputed here. Each bar grows from the baseline with a
// tiny per-day delay (capped so 31 cells never feel sluggish); the animation
// lives on a wrapper so the hover transform on the inner bar isn't fought by
// the fill-mode-locked entrance transform. The native title tooltip is
// replaced by a cursor-following custom one: hover a bar, the strip's shared
// tooltip tracks the pointer with per-day content and a color swatch.
function DayBars({ row }: { row: TargetAvailability }) {
  const days = row.days
  const downDays = days.filter((day) => day.status === "down").length
  const gapDays = days.filter((day) => day.status === "unknown").length
  const stripRef = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<{
    x: number
    day: AvailabilityDay
  } | null>(null)

  // Position is written to CSS vars only; React state just flips content.
  const moveTip = (e: React.MouseEvent, day: AvailabilityDay) => {
    const rect = stripRef.current?.getBoundingClientRect()
    if (!rect) return
    setTip((prev) => (prev?.day.date === day.date ? prev : { day, x: 0 }))
    const el = stripRef.current
    if (el) {
      el.style.setProperty("--tip-x", `${e.clientX - rect.left}px`)
      el.style.setProperty("--tip-y", `${e.clientY - rect.top}px`)
    }
  }

  return (
    <div
      aria-label={`${row.name}: ${days.length} hari, uptime ${formatPct(
        row.uptime_pct
      )}, ${downDays} hari down, ${gapDays} hari tanpa data`}
      className="relative mt-4"
      role="img"
    >
      <div
        aria-hidden="true"
        className="flex h-8 items-stretch gap-[3px]"
        onMouseLeave={() => setTip(null)}
        ref={stripRef}
      >
        {tip ? (
          <div
            className="glass pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-[calc(100%+10px)] rounded-lg px-2.5 py-1.5 text-[11px] whitespace-nowrap shadow-xl animate-in fade-in zoom-in-95 duration-150"
            style={{ left: "var(--tip-x)", top: "var(--tip-y)" }}
          >
            <span className="font-medium">
              {formatDateLong(tip.day.date)}
            </span>
            <span className="text-muted-foreground">
              {tip.day.uptime_pct === null
                ? ` · coverage ${tip.day.coverage_pct.toFixed(1)}%`
                : ` · ${formatPct(tip.day.uptime_pct)}`}
            </span>
            {tip.day.down_seconds > 0 ? (
              <span className="text-destructive">
                {" "}
                · down {formatDuration(tip.day.down_seconds)}
              </span>
            ) : null}
            {tip.day.unknown_seconds > 0 ? (
              <span className="text-muted-foreground">
                {" "}
                · tanpa data {formatDuration(tip.day.unknown_seconds)}
              </span>
            ) : null}
            {tip.day.down_events > 0 ? (
              <span className="text-warning">
                {" "}
                · {tip.day.down_events} kejadian
              </span>
            ) : null}
          </div>
        ) : null}
        {days.map((day, index) => {
          const band = pctBand(day.uptime_pct)
          return (
            <div
              className={`min-w-0 flex-1 origin-bottom animate-[bar-grow_0.6s_cubic-bezier(0.16,1,0.3,1)_both]`}
              key={day.date}
              style={{ animationDelay: `${Math.min(index * 16, 560)}ms` }}
            >
              <div
                className={`h-full origin-bottom rounded-[3px] transition-[transform,filter] duration-150 hover:scale-y-110 hover:brightness-125 ${barTone[band]} ${
                  // Shape, not just hue: the worst band gets a bright outline so
                  // it survives greyscale and colorblind vision.
                  band === "crit" ? "ring-1 ring-destructive ring-inset" : ""
                }`}
                onMouseMove={(e) => moveTip(e, day)}
              />
            </div>
          )
        })}
      </div>
      <div
        aria-hidden="true"
        className="mt-1.5 flex justify-between font-mono text-[10px] text-muted-foreground"
      >
        <span>{days.length ? formatDate(days[0].date) : "—"}</span>
        <span>
          {days.length ? formatDate(days[days.length - 1].date) : "—"}
        </span>
      </div>
    </div>
  )
}

function Legend() {
  const items: { tone: Band; label: string }[] = [
    { tone: "crit", label: "< 40%" },
    { tone: "low", label: "40\u201380%" },
    { tone: "mid", label: "80\u201390%" },
    { tone: "good", label: "90\u201395%" },
    { tone: "best", label: "95\u2013100%" },
    { tone: "muted", label: "Tanpa data" },
  ]
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      {items.map((item) => (
        <li className="inline-flex items-center gap-1.5" key={item.tone}>
          <span
            aria-hidden="true"
            className={`size-2 rounded-[2px] ${barTone[item.tone]}`}
          />
          {item.label}
        </li>
      ))}
    </ul>
  )
}

// PulsingDot marks ongoing incidents; the ping is decorative and hidden from
// the accessibility tree, the surrounding text carries the meaning.
function PulsingDot({ className }: { className: string }) {
  return (
    <span className={`relative flex size-1.5 ${className ?? ""}`}>
      <span
        aria-hidden="true"
        className={`absolute inline-flex size-full animate-ping rounded-full opacity-75 ${className}`}
      />
      <span
        aria-hidden="true"
        className={`relative inline-flex size-1.5 rounded-full ${className}`}
      />
    </span>
  )
}

// OutageList shows today's up/down totals plus the individual down spans that
// overlap today, with the RFO the backend joined onto them. Data gaps are not
// outages, so they aren't listed here at all.
function OutageList({
  row,
  editable,
  onRecord,
}: {
  row: TargetAvailability
  editable: boolean
  onRecord: (segment: AvailabilitySegment) => void
}) {
  // The card's summary covers the whole month; this list only reports today
  // (browser-local). Filter by overlap, not by start date: a span that began
  // yesterday but is still open today is today's downtime.
  const now = new Date()
  const today = localDateKey(now)
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const todays = row.segments.filter(
    (segment) =>
      new Date(segment.end) > dayStart && new Date(segment.start) < dayEnd
  )
  const down = todays.filter((segment) => segment.status === "down")
  // Totals come from the backend's today bucket, so they agree with the
  // strip's last cell; missing coverage simply reads as zero, not an error.
  const todayBucket = row.days.find((day) => day.date === today)
  return (
    <div className="mt-4 border-t border-border/60 pt-3">
      <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-xs">
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">Total Uptime</dt>
          <dd className="font-mono text-success tabular-nums">
            {formatDuration(todayBucket?.up_seconds ?? 0)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">Total Down</dt>
          <dd className="font-mono text-destructive tabular-nums">
            {formatDuration(todayBucket?.down_seconds ?? 0)}
          </dd>
        </div>
      </dl>

      {down.length > 0 ? (
        <ul className="mt-2 space-y-1.5">
          {down.map((segment, index) => (
            <li
              className={`rounded-lg bg-destructive/5 px-2.5 py-2 ring-1 ring-destructive/15 transition-colors hover:bg-destructive/10 animate-in fade-in slide-in-from-left-2 fill-mode-both duration-400 ${EASE_OUT}`}
              key={`${segment.start}-${segment.end}`}
              style={{ animationDelay: `${Math.min(index * 60, 300)}ms` }}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-destructive"
                  />
                  Down
                  {segment.ongoing ? (
                    <Badge variant="warning">
                      <PulsingDot className="bg-warning" />
                      Berlangsung
                    </Badge>
                  ) : null}
                </span>
                <span className="font-mono text-[11px] text-destructive tabular-nums">
                  {formatDuration(overlapSeconds(segment, dayStart, dayEnd))}
                </span>
              </div>
              <time
                className="mt-0.5 block font-mono text-[11px] text-muted-foreground tabular-nums"
                dateTime={segment.start}
              >
                {formatDateLong(segment.date)} · {segmentWindow(segment)}
              </time>
              <p className="mt-1 text-[11px] break-words text-muted-foreground">
                {segment.rfo
                  ? `Penyebab: ${segment.rfo}`
                  : "Penyebab belum dicatat."}
              </p>
              {editable && !segment.incident_id ? (
                <Button
                  className="mt-1.5 -ml-2"
                  size="xs"
                  variant="ghost"
                  onClick={() => onRecord(segment)}
                >
                  Catat RFO
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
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
    <li
      className={`group relative flex flex-col rounded-xl border bg-card p-5 transition-[border-color,box-shadow] duration-300 ${EASE_OUT} hover:shadow-lg ${
        tone === "down"
          ? "border-destructive/30 hover:border-destructive/50 hover:shadow-destructive/10"
          : "border-border hover:border-primary/40 hover:shadow-primary/10"
      } ${cardEntrance}`}
      style={{ animationDelay: `${Math.min(index * 70, 420)}ms` }}
    >
      <div className="flex items-start gap-3">
        {tone === "down" ? (
          <span className="relative mt-1.5 flex size-2.5 shrink-0">
            <span
              aria-hidden="true"
              className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-60"
            />
            <span
              aria-hidden="true"
              className={`relative inline-flex size-2.5 rounded-full ${toneDot.down}`}
            />
          </span>
        ) : (
          <span
            aria-hidden="true"
            className={`mt-1.5 size-2.5 shrink-0 rounded-full ${toneDot[tone]}`}
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{row.name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {row.host || "—"}
          </p>
        </div>
        <div className="text-right">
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
                className={`font-mono text-xl leading-none font-semibold tabular-nums ${toneText[tone]}`}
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

      <DayBars row={row} />

      <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">Down</dt>
          <dd className="font-mono tabular-nums">
            {formatDuration(row.down_seconds)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">Up</dt>
          <dd className="font-mono tabular-nums">
            {formatDuration(row.up_seconds)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">Tanpa data</dt>
          <dd className="font-mono tabular-nums">
            {formatDuration(row.unknown_seconds)}
          </dd>
        </div>
      </dl>

      <OutageList
        editable={editable}
        onRecord={(segment) => onRecord(row, segment)}
        row={row}
      />
    </li>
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
  const fetching = useRef(false)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    setError("")
    try {
      setReport(
        await fetchAvailability({ ...reportRange(), tz: browserTimeZone() })
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const devices = report?.devices ?? []
  const downEvents = devices.reduce(
    (count, device) =>
      count + device.segments.filter((s) => s.status === "down").length,
    0
  )
  const monthLabel = report
    ? new Date(report.from).toLocaleDateString("id-ID", {
        month: "long",
        year: "numeric",
      })
    : "—"
  const total = report?.total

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
          <Button
            variant="outline"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />
            Muat ulang
          </Button>
        }
        description={`Ketersediaan bulan berjalan per device (sejak tanggal 1), dihitung dari sampel polling icmp.up · zona waktu ${browserTimeZone()}.`}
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
        <div
          aria-busy="true"
          className="mx-auto w-full max-w-6xl space-y-4"
        >
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                className="h-[92px] animate-pulse rounded-xl border border-border bg-card/50"
                key={i}
              />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div
                className="h-64 animate-pulse rounded-xl border border-border bg-card/50"
                key={i}
              />
            ))}
          </div>
          <p className="sr-only">Memuat ketersediaan…</p>
        </div>
      ) : devices.length === 0 ? (
        <div
          className={`mx-auto w-full max-w-6xl rounded-xl border border-dashed border-border bg-card/50 p-10 text-center ${cardEntrance}`}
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
              label="Uptime total"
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
              hint={total ? `dari ${formatDuration(total.observed_seconds)} observasi` : undefined}
              icon={<TrendingDown className="size-3.5" />}
              label="Total down"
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
              {devices.length}
            </StatTile>
          </div>

          <div
            className={`flex flex-wrap items-center justify-between gap-3 pt-1 animate-in fade-in fill-mode-both duration-500 ${EASE_OUT}`}
            style={{ animationDelay: "240ms" }}
          >
            <Legend />
          </div>

          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {devices.map((row, index) => (
              <DeviceCard
                editable={editable}
                index={index}
                key={row.target_id}
                onRecord={record}
                row={row}
              />
            ))}
          </ul>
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
