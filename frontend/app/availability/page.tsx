"use client"

import {
  CircleAlert,
  CircleCheck,
  CircleX,
  RefreshCw,
  TriangleAlert,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { AuthGuard } from "@/components/base/auth-guard"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { IncidentPanel } from "@/components/availability/incident-panel"
import { useSession } from "@/hooks/use-session"
import {
  fetchAvailability,
  fetchIncidents,
  type AvailabilityReport,
  type AvailabilitySegment,
  type Incident,
  type TargetAvailability,
} from "@/lib/api"

type Tone = "up" | "warn" | "down"

function toneOf(downtimePct: number | null): Tone {
  if (downtimePct === null) return "warn"
  if (downtimePct <= 0.5) return "up"
  if (downtimePct <= 5) return "warn"
  return "down"
}

const toneText: Record<Tone, string> = {
  up: "text-success",
  warn: "text-warning",
  down: "text-destructive",
}

const toneDot: Record<Tone, string> = {
  up: "bg-success shadow-[0_0_8px_var(--success)]",
  warn: "bg-warning shadow-[0_0_8px_var(--warning)]",
  down: "bg-destructive shadow-[0_0_8px_var(--destructive)]",
}

function statusLabel(tone: Tone) {
  if (tone === "up") return "Operasional"
  if (tone === "warn") return "Terganggu sebagian"
  return "Gangguan"
}

function todayLocalInput() {
  const now = new Date()
  const offset = now.getTimezoneOffset() * 60000
  return new Date(now.getTime() - offset).toISOString().slice(0, 10)
}

// ISO timestamp for local midnight `days` after the given YYYY-MM-DD date.
// Built with the local Date constructor so DST days keep their real length
// (23/25h) instead of assuming 24h; toISOString then carries the offset.
function localDayBoundary(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number)
  const local = new Date(year, month - 1, day + days, 0, 0, 0, 0)
  return local.toISOString()
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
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
// local date range used to request them.
function formatSegmentTime(value: string) {
  return new Date(value).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  })
}

function formatSegmentDate(value: string) {
  return new Date(value).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  })
}

function localDayKey(value: string) {
  const d = new Date(value)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function sameLocalDay(a: string, b: string) {
  return localDayKey(a) === localDayKey(b)
}

// groupSegments buckets periods by the local date they start, preserving the
// backend's chronological order. A span crossing midnight stays one entry.
function groupSegments(segments: AvailabilitySegment[]) {
  const groups: { key: string; date: string; items: AvailabilitySegment[] }[] =
    []
  for (const segment of segments) {
    const key = localDayKey(segment.start)
    const current = groups[groups.length - 1]
    if (current && current.key === key) {
      current.items.push(segment)
    } else {
      groups.push({ key, date: segment.start, items: [segment] })
    }
  }
  return groups
}

// PeriodList lists the down/unknown spans; up time stays in the summary. An end
// at the report's `to` is labelled as the range edge so it does not claim a
// recovery that was never observed.
function PeriodList({
  segments,
  rangeEnd,
}: {
  segments: AvailabilitySegment[]
  rangeEnd: string
}) {
  if (segments.length === 0) {
    return null
  }
  const rangeEndMs = new Date(rangeEnd).getTime()
  return (
    <div className="mt-4 border-t border-border/60 pt-3">
      <p className="text-xs font-medium text-muted-foreground">
        Periode down / unknown
      </p>
      <div className="mt-2 space-y-2">
        {groupSegments(segments).map((group) => (
          <div key={group.key}>
            <p className="text-[11px] text-muted-foreground">
              {formatSegmentDate(group.date)}
            </p>
            <ul className="mt-1 space-y-1">
              {group.items.map((segment) => {
                const openEnded =
                  new Date(segment.end).getTime() === rangeEndMs
                const endLabel = openEnded
                  ? "akhir rentang"
                  : sameLocalDay(segment.start, segment.end)
                    ? formatSegmentTime(segment.end)
                    : `${formatSegmentDate(segment.end)} ${formatSegmentTime(segment.end)}`
                return (
                  <li
                    className="flex items-center justify-between gap-2 text-xs"
                    key={`${segment.start}-${segment.end}`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={`size-1.5 shrink-0 rounded-full ${
                          segment.status === "down"
                            ? "bg-destructive"
                            : "bg-muted-foreground"
                        }`}
                      />
                      {segment.status === "down" ? "Down" : "Unknown"}
                    </span>
                    <time
                      className="font-mono tabular-nums text-muted-foreground"
                      dateTime={segment.start}
                    >
                      {formatSegmentTime(segment.start)} – {endLabel}
                    </time>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}

// uptimePct is the headline metric: up / (up + down). Null when nothing was
// observed. A healthy device reads 100%, matching the green tone.
function uptimePct(downtimePct: number | null): number | null {
  return downtimePct === null ? null : 100 - downtimePct
}

function timezoneLabel() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "lokal"
}

// UsageBar shows each device's range split into up/down/unknown. Widths are
// device-time fractions of the queried range, so the bar matches the numbers.
function UsageBar({
  row,
  rangeSeconds,
}: {
  row: TargetAvailability
  rangeSeconds: number
}) {
  const total = Math.max(rangeSeconds, 1)
  const pct = (seconds: number) => `${(seconds / total) * 100}%`
  return (
    <div
      aria-hidden="true"
      className="flex h-3 w-full overflow-hidden rounded-full bg-muted"
      title={`${formatDuration(row.up_seconds)} up · ${formatDuration(row.down_seconds)} down · ${formatDuration(row.unknown_seconds)} unknown`}
    >
      <div className="bg-success" style={{ width: pct(row.up_seconds) }} />
      <div
        className="bg-destructive"
        style={{ width: pct(row.down_seconds) }}
      />
      <div
        className="bg-muted-foreground/30"
        style={{
          width: pct(row.unknown_seconds),
          backgroundImage:
            "repeating-linear-gradient(45deg, transparent 0 3px, var(--background) 3px 4px)",
        }}
      />
    </div>
  )
}

function AvailabilityContent() {
  const [startDate, setStartDate] = useState(todayLocalInput)
  const [endDate, setEndDate] = useState(todayLocalInput)
  const [report, setReport] = useState<AvailabilityReport | null>(null)
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const fetching = useRef(false)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"

  const load = useCallback(async () => {
    if (startDate > endDate) {
      setError("Tanggal awal harus sebelum atau sama dengan tanggal akhir.")
      setLoading(false)
      return
    }
    if (fetching.current) return
    fetching.current = true
    setError("")
    const range = {
      from: localDayBoundary(startDate, 0),
      to: localDayBoundary(endDate, 1),
    }
    try {
      // Incidents are supplementary: a failure there must not blank the
      // availability view, so settle them independently.
      const [avail, inc] = await Promise.allSettled([
        fetchAvailability(range),
        fetchIncidents(range),
      ])
      if (avail.status === "fulfilled") {
        setReport(avail.value)
      } else {
        setError(
          avail.reason instanceof Error ? avail.reason.message : "Request failed"
        )
      }
      if (inc.status === "fulfilled") setIncidents(inc.value)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
      fetching.current = false
    }
  }, [startDate, endDate])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  // Merge a saved incident into local state so a note for a past outage outside
  // the selected range still appears instead of silently vanishing on reload.
  const mergeIncident = useCallback((saved: Incident) => {
    setIncidents((current) => {
      const next = current.filter((item) => item.id !== saved.id)
      next.push(saved)
      return next
    })
  }, [])

  const devices = report?.devices ?? []
  const total = report?.total
  const overallTone = toneOf(total?.downtime_pct ?? null)
  const incidentsByTarget = new Map<string, Incident[]>()
  for (const incident of incidents) {
    const list = incidentsByTarget.get(incident.target_id) ?? []
    list.push(incident)
    incidentsByTarget.set(incident.target_id, list)
  }

  return (
    <PageLayout>
      <PageHeader
        actions={
          <>
            <Input
              aria-label="Tanggal awal"
              className="w-[150px]"
              max={endDate}
              type="date"
              value={startDate}
              onChange={(event) => {
                setLoading(true)
                setStartDate(event.target.value)
              }}
            />
            <Input
              aria-label="Tanggal akhir"
              className="w-[150px]"
              min={startDate}
              max={todayLocalInput()}
              type="date"
              value={endDate}
              onChange={(event) => {
                setLoading(true)
                setEndDate(event.target.value)
              }}
            />
            <Button
              variant="outline"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className="size-4" />
              Muat ulang
            </Button>
          </>
        }
        description={`Ringkasan downtime per device dari sampel icmp.up · ${formatDate(startDate)} – ${formatDate(endDate)} · zona waktu ${timezoneLabel()}.`}
        title="Ketersediaan"
      />
      {error ? <Alert variant="destructive">{error}</Alert> : null}

      {loading ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          Memuat ketersediaan…
        </div>
      ) : devices.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center">
          <p className="font-medium">Belum ada device</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Tidak ada device dalam cakupan pada rentang ini.
          </p>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-6xl space-y-6">
          {total ? (
            <section
              aria-live="polite"
              className="flex items-center gap-4 rounded-xl border border-border bg-card px-6 py-5"
            >
              <span
                className={`size-3 shrink-0 rounded-full ${toneDot[overallTone]}`}
              />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {total.down_seconds === 0
                    ? "Tidak ada downtime teramati"
                    : `Total downtime ${formatDuration(total.down_seconds)}`}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {devices.length} device · uptime{" "}
                  {formatPct(uptimePct(total.downtime_pct))} · unknown{" "}
                  {formatDuration(total.unknown_seconds)}
                </p>
              </div>
              {overallTone === "up" ? (
                <CircleCheck
                  aria-hidden="true"
                  className="size-6 text-success"
                />
              ) : overallTone === "warn" ? (
                <TriangleAlert
                  aria-hidden="true"
                  className="size-6 text-warning"
                />
              ) : (
                <CircleX
                  aria-hidden="true"
                  className="size-6 text-destructive"
                />
              )}
            </section>
          ) : null}

          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {devices.map((row) => {
              const tone = toneOf(row.downtime_pct)
              // Script devices never emit icmp.up, so availability cannot be
              // derived. Show an explicit "not monitorable" notice instead of a
              // misleading all-unknown downtime card.
              if (row.kind === "script") {
                return (
                  <li
                    className="flex flex-col rounded-xl border border-dashed border-border bg-card/50 p-5"
                    key={row.target_id}
                  >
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
                <li
                  className="flex flex-col rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/40"
                  key={row.target_id}
                >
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
                      <p
                        className={`font-mono text-xl leading-none font-semibold tabular-nums ${toneText[tone]}`}
                      >
                        {formatPct(uptimePct(row.downtime_pct))}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {statusLabel(tone)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4">
                    <UsageBar
                      row={row}
                      rangeSeconds={report?.range_seconds ?? 1}
                    />
                  </div>

                  <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div className="flex items-baseline justify-between">
                      <dt className="text-muted-foreground">Down</dt>
                      <dd className="font-mono tabular-nums">
                        {formatDuration(row.down_seconds)}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <dt className="text-muted-foreground">Up</dt>
                      <dd className="font-mono tabular-nums">
                        {formatDuration(row.up_seconds)}
                      </dd>
                    </div>
                    <div className="col-span-2 flex items-baseline justify-between border-t border-border/60 pt-2">
                      <dt className="text-muted-foreground">
                        Unknown (celah data)
                      </dt>
                      <dd className="font-mono tabular-nums">
                        {formatDuration(row.unknown_seconds)}
                      </dd>
                    </div>
                  </dl>

                  <PeriodList
                    rangeEnd={report?.to ?? ""}
                    segments={row.segments ?? []}
                  />

                  {(() => {
                    const targetIncidents =
                      incidentsByTarget.get(row.target_id) ?? []
                    const hasDown = (row.segments ?? []).some(
                      (segment) => segment.status === "down"
                    )
                    // Hide the RFO panel entirely when the device had no down
                    // period and no recorded RFO: there is nothing to annotate.
                    if (targetIncidents.length === 0 && !hasDown) return null
                    return (
                      <IncidentPanel
                        targetId={row.target_id}
                        incidents={targetIncidents}
                        editable={editable}
                        onChanged={mergeIncident}
                      />
                    )
                  })()}
                </li>
              )
            })}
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
