"use client"

import { FileClock, ShieldCheck } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { SegmentRow } from "./availability-calendar"
import { excludedSoFLabels } from "./availability-format"
import type { AvailabilityReport, AvailabilitySegment, TargetAvailability } from "@/lib/api"

export function IncidentJournal({
  row,
  report,
  editable,
  onRecord,
}: {
  row: TargetAvailability
  report: AvailabilityReport
  editable: boolean
  onRecord: (segment: AvailabilitySegment) => void
}) {
  const start = new Date(report.from)
  const end = new Date(report.to)
  const down = row.segments.filter((segment) => segment.status === "down")
  const excludedCount = down.filter((segment) => !segment.sla_counted).length
  const excludedSoF = excludedSoFLabels(report.sla_policy)
  return (
    <section
      aria-labelledby="incident-journal-title"
      className="min-w-0 border-2 border-border bg-card shadow-brutal"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-border bg-muted px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3">
          <FileClock aria-hidden="true" className="size-5" />
          <div>
            <h2
              className="font-heading text-lg tracking-tight uppercase"
              id="incident-journal-title"
            >
              Jurnal gangguan
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              Kronologi dan tindak lanjut RFO
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {excludedCount > 0 ? (
            <Badge variant="muted">{excludedCount} non-SLA</Badge>
          ) : null}
          <Badge
            className={down.length === 0 ? "border-success" : ""}
            variant={down.length ? "destructive" : "outline"}
          >
            {down.length} kejadian
          </Badge>
        </div>
      </div>
      <div className="p-4 sm:p-5">
        {down.length === 0 ? (
          <div className="border-2 border-dashed border-border px-5 py-10 text-center">
            <ShieldCheck
              aria-hidden="true"
              className="mx-auto size-8 text-success"
            />
            <p className="mt-3 font-semibold">Bulan ini bersih</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Tidak ada gangguan tercatat pada bulan ini.
            </p>
          </div>
        ) : (
          <ol className="space-y-6">
            {down.map((segment, index) => (
              <SegmentRow
                dayEnd={end}
                dayStart={start}
                editable={editable}
                index={index}
                key={`${segment.start}-${segment.end}`}
                onRecord={onRecord}
                segment={segment}
              />
            ))}
          </ol>
        )}
        {down.length > 0 || excludedSoF.length > 0 ? (
          <p className="mt-6 border-t-2 border-border/30 pt-3 font-mono text-[11px] text-muted-foreground">
            {down.length > 0 ? "Durasi dibatasi rentang laporan yang dipilih." : ""}
            {down.length > 0 && excludedSoF.length > 0 ? " " : ""}
            {excludedSoF.length > 0
              ? `SLA tidak menghitung SoF: ${excludedSoF.join(", ")}.`
              : ""}
          </p>
        ) : null}
      </div>
    </section>
  )
}
