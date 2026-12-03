"use client"

import { CircleAlert, RefreshCw } from "lucide-react"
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

const barTone: Record<Tone, string> = {
  up: "bg-success",
  warn: "bg-warning",
  down: "bg-destructive",
  muted: "bg-muted-foreground/25",
}

function statusLabel(status: string) {
  if (status === "up") return "Operasional"
  if (status === "degraded") return "Terganggu sebagian"
  if (status === "down") return "Gangguan"
  return "Tanpa data"
}

function dayTooltip(day: AvailabilityDay) {
  const parts = [
    day.uptime_pct === null
      ? `${formatDateLong(day.date)} · coverage ${day.coverage_pct.toFixed(1)}%`
      : `${formatDateLong(day.date)} · ${formatPct(day.uptime_pct)}`,
  ]
  if (day.down_seconds > 0)
    parts.push(`down ${formatDuration(day.down_seconds)}`)
  if (day.unknown_seconds > 0)
    parts.push(`tanpa data ${formatDuration(day.unknown_seconds)}`)
  if (day.down_events > 0) parts.push(`${day.down_events} kejadian`)
  return parts.join(" · ")
}

// DayBars is the Uptime-Kuma-style strip: one column per local day, coloured by
// the backend's daily verdict. The numbers behind each cell come from the
// response; nothing is recomputed here.
function DayBars({ row }: { row: TargetAvailability }) {
  const days = row.days
  const downDays = days.filter((day) => day.status === "down").length
  const gapDays = days.filter((day) => day.status === "unknown").length
  return (
    <div
      aria-label={`${row.name}: ${days.length} hari, uptime ${formatPct(
        row.uptime_pct
      )}, ${downDays} hari down, ${gapDays} hari tanpa data`}
      className="mt-4"
      role="img"
    >
      <div aria-hidden="true" className="flex h-8 items-stretch gap-px">
        {days.map((day) => {
          const tone = toneOf(day.status)
          return (
            <div
              className={`min-w-0 flex-1 rounded-[2px] ${barTone[tone]} ${
                // Shape, not just hue: a down day is taller-looking with a
                // bright outline so it survives greyscale and colorblind vision.
                tone === "down"
                  ? "ring-1 ring-destructive ring-inset"
                  : tone === "warn"
                    ? "ring-1 ring-warning/60 ring-inset"
                    : ""
              }`}
              key={day.date}
              title={dayTooltip(day)}
            />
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
  const items: { tone: Tone; label: string }[] = [
    { tone: "up", label: "Up" },
    { tone: "warn", label: "Terganggu" },
    { tone: "down", label: "Down" },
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

// OutageList lists actual down spans with the RFO the backend joined onto them.
// Data gaps are not outages: they collapse into one footer line that points at
// the "Tanpa data" column, instead of a row each that buries the real downtime.
function OutageList({
  row,
  editable,
  onRecord,
}: {
  row: TargetAvailability
  editable: boolean
  onRecord: (segment: AvailabilitySegment) => void
}) {
  const down = row.segments.filter((segment) => segment.status === "down")
  const gaps = row.segments.length - down.length
  return (
    <div className="mt-4 border-t border-border/60 pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">Gangguan</p>
        <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
          {down.length === 0 ? "tidak ada" : `${down.length} kejadian`}
        </p>
      </div>

      {down.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {row.observed_seconds === 0
            ? "Tidak ada data yang terekam pada rentang ini."
            : "Tidak ada downtime pada rentang ini."}
        </p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {down.map((segment) => (
            <li
              className="rounded-lg bg-destructive/5 px-2.5 py-2 ring-1 ring-destructive/15"
              key={`${segment.start}-${segment.end}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-destructive"
                  />
                  Down
                  {segment.ongoing ? (
                    <Badge variant="warning">Berlangsung</Badge>
                  ) : null}
                </span>
                <span className="font-mono text-[11px] text-destructive tabular-nums">
                  {formatDuration(segment.duration_seconds)}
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
      )}

      {gaps > 0 ? (
        <p className="mt-2 text-[11px] text-muted-foreground">
          {gaps} celah data · {formatDuration(row.unknown_seconds)} tanpa sampel
          polling, bukan downtime.
        </p>
      ) : null}
    </div>
  )
}

function DeviceCard({
  row,
  editable,
  onRecord,
}: {
  row: TargetAvailability
  editable: boolean
  onRecord: (row: TargetAvailability, segment: AvailabilitySegment) => void
}) {
  const tone = toneOf(row.current_status)
  if (row.kind === "script") {
    return (
      <li className="flex flex-col rounded-xl border border-dashed border-border bg-card/50 p-5">
        <div className="flex items-start gap-3">
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{row.name}</p>
            <p className="truncate font-mono text-xs text-muted-foreground">
              script
            </p>
          </div>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">
          Device bersistem script saat ini belum dapat termonitor
          ketersediaannya.
        </p>
      </li>
    )
  }
  return (
    <li className="flex flex-col rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/40">
      <div className="flex items-start gap-3">
        <span
          className={`mt-1.5 size-2.5 shrink-0 rounded-full ${toneDot[tone]}`}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{row.name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {row.host || "—"}
            {row.kind ? ` · ${row.kind}` : ""}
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
                {formatPct(row.uptime_pct)}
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
            <RefreshCw className="size-4" />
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
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          Memuat ketersediaan…
        </div>
      ) : devices.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center">
          <p className="font-medium">Belum ada device</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Tidak ada device dalam cakupan saat ini.
          </p>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-6xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Legend />
            <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {report?.days.length ?? 0} hari · {devices.length} device ·{" "}
              {(report?.total.observed_seconds ?? 0) === 0
                ? "tidak ada data terekam"
                : `total down ${formatDuration(report?.total.down_seconds ?? 0)}`}
            </p>
          </div>
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {devices.map((row) => (
              <DeviceCard
                editable={editable}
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
