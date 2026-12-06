// DayBars and everything the availability strip needs: the per-day band scale,
// the hover tooltip, the click-to-open day dialog, its segment rows, and the
// legend. Kept out of app/availability/page.tsx so the page stays a layout.
"use client"

import { useRef, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  browserTimeZone,
  type AvailabilityDay,
  type AvailabilitySegment,
  type TargetAvailability,
} from "@/lib/api"

// Shared entrance curve: fast start, gentle settle (ease-out quint).
export const EASE_OUT = "ease-[cubic-bezier(0.16,1,0.3,1)]"

export function formatDate(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  })
}

export function formatDateLong(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day).toLocaleDateString("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
  })
}

// formatDuration renders whole seconds as the largest useful units.
export function formatDuration(seconds: number) {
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
// local dates the backend bucketed. The zone abbreviation (WITA/WIB/UTC…) is
// appended once, on the end time, so the window reads "01.20 – 02.07 WITA".
function formatSegmentTime(value: string, withZone = false) {
  return new Date(value).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    ...(withZone ? { timeZoneName: "short" as const } : {}),
  })
}

function segmentWindow(segment: AvailabilitySegment) {
  return `${formatSegmentTime(segment.start)} – ${formatSegmentTime(segment.end, true)}`
}

// Seconds of a segment that fall inside [start, end), so a span crossing
// midnight only counts today's share.
function overlapSeconds(segment: AvailabilitySegment, start: Date, end: Date) {
  const from = Math.max(new Date(segment.start).getTime(), start.getTime())
  const to = Math.min(new Date(segment.end).getTime(), end.getTime())
  return Math.max(0, Math.round((to - from) / 1000))
}

// Local bounds of a backend day cell (YYYY-MM-DD, already in the browser's
// zone), used to clip segments to that day.
function dayBounds(date: string) {
  const [year, month, day] = date.split("-").map(Number)
  return {
    start: new Date(year, month - 1, day),
    end: new Date(year, month - 1, day + 1),
  }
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

// One flat colour per band, stepped in lightness as well as hue: red → orange →
// yellow → teal → green. The previous scale was two near-identical warms and two
// near-identical greens, which read as one blur at 8px tall. A slight vertical
// gradient keeps depth without letting the bottom half wash out.
const barTone: Record<Band, string> = {
  crit: "bg-gradient-to-b from-uptime-crit to-uptime-crit/70",
  low: "bg-gradient-to-b from-uptime-low to-uptime-low/70",
  mid: "bg-gradient-to-b from-uptime-mid to-uptime-mid/70",
  good: "bg-gradient-to-b from-uptime-good to-uptime-good/70",
  best: "bg-gradient-to-b from-uptime-best to-uptime-best/70",
  muted: "bg-gradient-to-b from-muted-foreground/30 to-muted-foreground/10",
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

// SegmentRow is one down span, clipped to the parent's day bounds; shared by
// the "today" list and the per-day dialog so both read the same.
export function SegmentRow({
  segment,
  dayStart,
  dayEnd,
  editable,
  onRecord,
  index,
}: {
  segment: AvailabilitySegment
  dayStart: Date
  dayEnd: Date
  editable: boolean
  onRecord: (segment: AvailabilitySegment) => void
  index: number
}) {
  return (
    <li
      className={`animate-in rounded-lg bg-destructive/5 px-2.5 py-2 ring-1 ring-destructive/15 transition-colors duration-400 fill-mode-both fade-in slide-in-from-left-2 hover:bg-destructive/10 ${EASE_OUT}`}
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
        {segment.rfo ? `Penyebab: ${segment.rfo}` : "Penyebab belum dicatat."}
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
  )
}

export function Legend() {
  const items: { tone: Band; label: string }[] = [
    { tone: "crit", label: "< 40%" },
    { tone: "low", label: "40–80%" },
    { tone: "mid", label: "80–90%" },
    { tone: "good", label: "90–95%" },
    { tone: "best", label: "95–100%" },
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

// aria label for one bar: the dialog's summary in one sentence.
function dayLabel(day: AvailabilityDay) {
  if (day.uptime_pct === null) {
    return `${formatDateLong(day.date)}: tanpa data (cakupan ${day.coverage_pct.toFixed(
      1
    )}%)`
  }
  const parts = [
    `${formatDateLong(day.date)}: uptime ${formatPct(day.uptime_pct)}`,
  ]
  if (day.down_seconds > 0)
    parts.push(`down ${formatDuration(day.down_seconds)}`)
  if (day.down_events > 0) parts.push(`${day.down_events} kejadian`)
  return parts.join(", ")
}

// DayBars is the Uptime-Kuma-style strip: one column per local day, coloured by
// the backend's daily verdict. The numbers behind each cell come from the
// response; nothing is recomputed here. Each bar grows from the baseline with a
// tiny per-day delay (capped so 31 cells never feel sluggish); the animation
// lives on a wrapper so the hover transform on the inner bar isn't fought by
// the fill-mode-locked entrance transform. The native title tooltip is
// replaced by a cursor-following custom one: hover a bar, the strip's shared
// tooltip tracks the pointer with per-day content and a color swatch. Each bar
// is a button: clicking opens that day's detail dialog, built from the
// segments already in the response — no extra request.
export function DayBars({
  row,
  editable,
  onRecord,
}: {
  row: TargetAvailability
  editable: boolean
  onRecord: (segment: AvailabilitySegment) => void
}) {
  const days = row.days
  const stripRef = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<{
    x: number
    day: AvailabilityDay
  } | null>(null)
  const [picked, setPicked] = useState<AvailabilityDay | null>(null)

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

  const bounds = picked ? dayBounds(picked.date) : null
  const pickedDown = bounds
    ? row.segments.filter(
        (segment) =>
          segment.status === "down" &&
          new Date(segment.end) > bounds.start &&
          new Date(segment.start) < bounds.end
      )
    : []

  return (
    <div className="relative">
      <p className="sr-only">{`${row.name}: ${days.length} hari, uptime ${formatPct(
        row.uptime_pct
      )}. Pilih satu bar untuk detail harian.`}</p>
      <div
        className="flex h-8 items-stretch gap-[3px]"
        onMouseLeave={() => setTip(null)}
        ref={stripRef}
      >
        {tip ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-[calc(100%+10px)] animate-in rounded-lg glass px-2.5 py-1.5 text-[11px] whitespace-nowrap shadow-xl duration-150 zoom-in-95 fade-in"
            style={{ left: "var(--tip-x)", top: "var(--tip-y)" }}
          >
            <span className="font-medium">{formatDateLong(tip.day.date)}</span>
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
              <button
                aria-haspopup="dialog"
                aria-label={dayLabel(day)}
                className={`block h-full w-full origin-bottom cursor-pointer rounded-[3px] transition-[transform,filter] duration-150 hover:scale-y-110 hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${barTone[band]} ${
                  // Shape, not just hue: the worst band gets a bright outline so
                  // it survives greyscale and colorblind vision.
                  band === "crit" ? "ring-1 ring-destructive ring-inset" : ""
                }`}
                onBlur={() => setTip(null)}
                onClick={() => setPicked(day)}
                onMouseMove={(e) => moveTip(e, day)}
                type="button"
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

      <Dialog
        open={picked !== null}
        onOpenChange={(next) => !next && setPicked(null)}
      >
        <DialogContent className="max-h-[90vh] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-lg tracking-tight">
              {picked ? formatDateLong(picked.date) : "Detail hari"}
            </DialogTitle>
            <DialogDescription>
              {row.name} · zona waktu {browserTimeZone()}
            </DialogDescription>
          </DialogHeader>
          {picked && bounds ? (
            <div className="-mx-1 max-h-[64vh] space-y-3 overflow-y-auto px-1">
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-2">
                  <dt className="text-[11px] text-muted-foreground">Uptime</dt>
                  <dd className="font-mono font-semibold tabular-nums">
                    {picked.uptime_pct === null
                      ? "—"
                      : formatPct(picked.uptime_pct)}
                  </dd>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-2">
                  <dt className="text-[11px] text-muted-foreground">Cakupan</dt>
                  <dd className="font-mono font-semibold tabular-nums">
                    {picked.coverage_pct.toFixed(1)}%
                  </dd>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-2">
                  <dt className="text-[11px] text-muted-foreground">Up</dt>
                  <dd className="font-mono font-semibold text-success tabular-nums">
                    {formatDuration(picked.up_seconds)}
                  </dd>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-2">
                  <dt className="text-[11px] text-muted-foreground">Down</dt>
                  <dd className="font-mono font-semibold text-destructive tabular-nums">
                    {formatDuration(picked.down_seconds)}
                  </dd>
                </div>
              </dl>
              {pickedDown.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {picked.uptime_pct === null
                    ? "Tidak ada sampel polling pada hari ini."
                    : "Tidak ada gangguan tercatat pada hari ini."}
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {pickedDown.map((segment, index) => (
                    <SegmentRow
                      dayEnd={bounds.end}
                      dayStart={bounds.start}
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
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
