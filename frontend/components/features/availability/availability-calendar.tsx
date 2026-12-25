"use client"

import { useId, useState } from "react"
import { CalendarDays, CircleAlert } from "lucide-react"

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
import {
  calendarCells,
  dayBounds,
  formatDateLong,
  formatDuration,
  overlapSeconds,
} from "./availability-utils"
import { sofLabel } from "./availability-format"

function formatPct(value: number | null) {
  return value === null ? "—" : `${value.toFixed(2)}%`
}

function formatSegmentTime(value: string, withZone = false) {
  return new Date(value).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    ...(withZone ? { timeZoneName: "short" as const } : {}),
  })
}

type Band = "crit" | "low" | "mid" | "good" | "best" | "muted"

// The backend percentages are bucketed, never recalculated from segment counts.
function pctBand(pct: number | null): Band {
  if (pct === null) return "muted"
  if (pct < 40) return "crit"
  if (pct < 80) return "low"
  if (pct < 90) return "mid"
  if (pct < 95) return "good"
  return "best"
}

const cellTone: Record<Band, string> = {
  crit: "bg-uptime-crit text-success-foreground ring-2 ring-tone-ink ring-inset dark:text-tone-ink",
  low: "bg-uptime-low text-tone-ink",
  mid: "bg-uptime-mid text-tone-ink",
  good: "bg-uptime-good text-tone-ink",
  best: "bg-uptime-best text-tone-ink",
  muted: "bg-muted text-muted-foreground",
}

export function Legend() {
  const items: { tone: Band; label: string }[] = [
    { tone: "crit", label: "< 40%" },
    { tone: "low", label: "40–80%" },
    { tone: "mid", label: "80–90%" },
    { tone: "good", label: "90–95%" },
    { tone: "best", label: "95–100%" },
    { tone: "muted", label: "Uptime belum tersedia" },
  ]
  return (
    <ul
      aria-label="Legenda uptime harian"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-[11px] text-muted-foreground"
    >
      {items.map((item) => (
        <li className="inline-flex items-center gap-1.5" key={item.tone}>
          <span
            aria-hidden="true"
            className={`size-3 ${cellTone[item.tone]}`}
          />
          {item.label}
        </li>
      ))}
    </ul>
  )
}

function dayLabel(day: AvailabilityDay) {
  if (day.uptime_pct === null) {
    const availability =
      day.up_seconds + day.down_seconds > 0
        ? "uptime belum tersedia karena cakupan belum cukup"
        : "tanpa sampel"
    return `${formatDateLong(day.date)}: ${availability}, cakupan ${day.coverage_pct.toFixed(1)}%. Buka detail hari.`
  }
  return [
    `${formatDateLong(day.date)}: uptime ${formatPct(day.uptime_pct)}`,
    `cakupan ${day.coverage_pct.toFixed(1)}%`,
    `down ${formatDuration(day.down_seconds)}`,
    ...(day.excluded_down_seconds > 0
      ? [`non-SLA ${formatDuration(day.excluded_down_seconds)}`]
      : []),
    `${day.down_events} kejadian. Buka detail hari.`,
  ].join(", ")
}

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
  const recorded = Boolean(segment.incident_id)
  const sof = sofLabel(segment.sof)
  const excluded = !segment.sla_counted
  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3 sm:grid-cols-[2.5rem_minmax(0,1fr)] sm:gap-4">
      <span
        aria-hidden="true"
        className={`flex size-8 items-center justify-center border-2 border-border font-mono text-xs font-bold shadow-brutal-sm sm:size-10 ${
          excluded ? "bg-muted text-foreground" : "bg-tone-coral text-tone-ink"
        }`}
      >
        {String(index + 1).padStart(2, "0")}
      </span>
      <div
        className={`min-w-0 border-l-2 pb-1 pl-3 sm:pl-4 ${
          excluded ? "border-muted-foreground/60" : "border-destructive"
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <time
            className="font-heading text-sm tracking-tight uppercase"
            dateTime={segment.start}
          >
            {formatDateLong(segment.date)}
          </time>
          {segment.ongoing ? (
            <Badge variant="warning">Berlangsung</Badge>
          ) : null}
          {sof ? <Badge variant="outline">SoF: {sof}</Badge> : null}
          {excluded ? (
            <Badge variant="muted">Tidak dihitung SLA</Badge>
          ) : null}
          <Badge
            className={recorded ? "border-success text-foreground" : ""}
            variant="outline"
          >
            {recorded ? "RFO tercatat" : "RFO belum dicatat"}
          </Badge>
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="font-mono text-xs text-muted-foreground tabular-nums">
            {formatSegmentTime(segment.start)} –{" "}
            {formatSegmentTime(segment.end, true)}
          </p>
          <p className="font-mono text-sm font-bold tabular-nums">
            {formatDuration(overlapSeconds(segment, dayStart, dayEnd))}
          </p>
        </div>
        <p className="mt-3 text-sm break-words text-muted-foreground">
          {segment.rfo || "Penyebab belum dicatat."}
        </p>
        {editable && !recorded ? (
          <Button
            className="mt-3 min-h-11"
            size="sm"
            variant="outline"
            onClick={() => onRecord(segment)}
          >
            Catat RFO
          </Button>
        ) : null}
      </div>
    </li>
  )
}

function DayDetails({
  day,
  segments,
}: {
  day: AvailabilityDay
  segments: AvailabilitySegment[]
}) {
  const stats = [
    ["Uptime", formatPct(day.uptime_pct)],
    ["Cakupan", `${day.coverage_pct.toFixed(1)}%`],
    ["Up", formatDuration(day.up_seconds)],
    ["Down SLA", formatDuration(day.down_seconds)],
  ]
  if (day.excluded_down_seconds > 0) {
    stats.push(["Dikecualikan SLA", formatDuration(day.excluded_down_seconds)])
  }
  return (
    <>
      <dl className="grid grid-cols-2 gap-2">
        {stats.map(([label, value]) => (
          <div className="border-2 border-border bg-muted p-3" key={label}>
            <dt className="font-mono text-[11px] text-muted-foreground uppercase">
              {label}
            </dt>
            <dd className="mt-1 font-mono text-sm font-semibold tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {segments.length === 0 ? (
        <p className="border-l-2 border-primary pl-3 text-sm text-muted-foreground">
          {day.uptime_pct !== null
            ? "Tidak ada gangguan tercatat pada hari ini."
            : day.up_seconds + day.down_seconds > 0
              ? "Sampel ada, tetapi cakupan belum cukup untuk menghitung uptime harian. Tidak ada gangguan tercatat."
              : "Tidak ada sampel polling pada hari ini."}
        </p>
      ) : null}
    </>
  )
}

// One visible inspector serves both hover and keyboard focus. Full values also
// remain available in each cell's accessible name, day dialog, and daily table.
export function AvailabilityCalendar({
  row,
  editable,
  onRecord,
}: {
  row: TargetAvailability
  editable: boolean
  onRecord: (segment: AvailabilitySegment) => void
}) {
  const [inspected, setInspected] = useState<AvailabilityDay | null>(null)
  const [picked, setPicked] = useState<AvailabilityDay | null>(null)
  const tipId = useId()
  const cells = calendarCells(row.days)
  const bounds = picked ? dayBounds(picked.date) : null
  const pickedDown = bounds
    ? row.segments.filter(
        (segment) =>
          new Date(segment.end) > bounds.start &&
          new Date(segment.start) < bounds.end
      )
    : []

  return (
    <section
      aria-labelledby="availability-calendar-title"
      className="min-w-0 border-2 border-border bg-card shadow-brutal"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-border bg-muted px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3">
          <CalendarDays aria-hidden="true" className="size-5" />
          <div>
            <h2
              className="font-heading text-lg tracking-tight uppercase"
              id="availability-calendar-title"
            >
              Peta harian
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              Senin–Minggu · pilih tanggal untuk detail
            </p>
          </div>
        </div>
        <Badge variant="outline">{row.days.length} hari</Badge>
      </div>

      <div className="p-3 sm:p-5">
        <div
          aria-live="polite"
          className="mb-4 min-h-14 border-l-4 border-primary bg-background px-3 py-2 text-xs"
          id={tipId}
        >
          {inspected ? (
            <>
              <p className="font-semibold">{formatDateLong(inspected.date)}</p>
              <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                {inspected.uptime_pct === null
                  ? `Uptime belum tersedia · coverage ${inspected.coverage_pct.toFixed(1)}%`
                  : `${formatPct(inspected.uptime_pct)} · coverage ${inspected.coverage_pct.toFixed(1)}% · down ${formatDuration(inspected.down_seconds)}${inspected.excluded_down_seconds > 0 ? ` · non-SLA ${formatDuration(inspected.excluded_down_seconds)}` : ""} · ${inspected.down_events} kejadian`}
              </p>
            </>
          ) : (
            <p className="py-1 text-muted-foreground">
              Arahkan atau fokuskan tanggal untuk membaca detail harian.
            </p>
          )}
        </div>

        <div
          aria-hidden="true"
          className="mb-1 grid grid-cols-7 gap-1 text-center font-mono text-[10px] font-bold text-muted-foreground sm:gap-2 sm:text-[11px]"
        >
          {["SEN", "SEL", "RAB", "KAM", "JUM", "SAB", "MIN"].map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div
          className="grid grid-cols-7 gap-1 sm:gap-2"
          role="group"
          aria-label={`Kalender uptime ${row.name}`}
        >
          {cells.map((day, index) =>
            day === null ? (
              <span
                aria-hidden="true"
                className="min-h-11 sm:min-h-20"
                key={`blank-${index}`}
              />
            ) : (
              <button
                aria-describedby={
                  inspected?.date === day.date ? tipId : undefined
                }
                aria-haspopup="dialog"
                aria-label={dayLabel(day)}
                className={`relative min-h-11 cursor-pointer p-1 text-left transition-[filter] duration-150 hover:brightness-110 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-20 sm:p-2 ${cellTone[pctBand(day.uptime_pct)]}`}
                key={day.date}
                onBlur={() => setInspected(null)}
                onClick={() => setPicked(day)}
                onFocus={() => setInspected(day)}
                onMouseEnter={() => setInspected(day)}
                onMouseLeave={() => setInspected(null)}
                type="button"
              >
                <span className="font-mono text-xs font-bold sm:text-sm">
                  {Number(day.date.slice(-2))}
                </span>
                {day.down_events > 0 ? (
                  <span className="absolute right-1 bottom-1 inline-flex items-center gap-0.5 font-mono text-[10px] font-bold sm:right-2 sm:bottom-2 sm:text-[11px]">
                    <CircleAlert aria-hidden="true" className="size-3" />
                    {day.down_events}
                  </span>
                ) : null}
              </button>
            )
          )}
        </div>
        <div className="mt-5 border-t-2 border-border/30 pt-4">
          <Legend />
        </div>
      </div>

      <Dialog
        open={picked !== null}
        onOpenChange={(next) => {
          if (!next) setPicked(null)
        }}
      >
        <DialogContent className="max-h-[90vh] sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {picked ? formatDateLong(picked.date) : "Detail hari"}
            </DialogTitle>
            <DialogDescription>
              {row.name} · zona waktu {browserTimeZone()}
            </DialogDescription>
          </DialogHeader>
          {picked && bounds ? (
            <div className="-mx-1 max-h-[64vh] space-y-5 overflow-y-auto px-1">
              <DayDetails day={picked} segments={pickedDown} />
              {pickedDown.length > 0 ? (
                <ol className="space-y-5">
                  {pickedDown.map((segment, index) => (
                    <SegmentRow
                      dayEnd={bounds.end}
                      dayStart={bounds.start}
                      editable={editable}
                      index={index}
                      key={`${segment.start}-${segment.end}`}
                      onRecord={(segment) => {
                        setPicked(null)
                        onRecord(segment)
                      }}
                      segment={segment}
                    />
                  ))}
                </ol>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  )
}
