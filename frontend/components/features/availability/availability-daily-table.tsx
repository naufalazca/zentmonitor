"use client"

import { Database, TableProperties } from "lucide-react"

import { formatDate, formatDuration } from "./availability-utils"
import type { TargetAvailability } from "@/lib/api"

export function DailyTable({ row }: { row: TargetAvailability }) {
  return (
    <section
      aria-labelledby="daily-table-title"
      className="min-w-0 border-2 border-border bg-card shadow-brutal"
    >
      <div className="flex items-center justify-between gap-3 border-b-2 border-border bg-muted px-4 py-4">
        <div className="flex items-center gap-3">
          <TableProperties aria-hidden="true" className="size-5" />
          <div>
            <h2
              className="font-heading text-lg tracking-tight uppercase"
              id="daily-table-title"
            >
              Data harian
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              Alternatif tabel kalender
            </p>
          </div>
        </div>
        <Database aria-hidden="true" className="size-4 text-muted-foreground" />
      </div>
      <dl className="grid grid-cols-2 border-b-2 border-border">
        <div className="p-4">
          <dt className="font-mono text-[11px] text-muted-foreground uppercase">
            Cakupan
          </dt>
          <dd className="mt-1 font-mono text-lg font-bold tabular-nums">
            {row.coverage_pct.toFixed(1)}%
          </dd>
        </div>
        <div className="border-l-2 border-border p-4">
          <dt className="font-mono text-[11px] text-muted-foreground uppercase">
            Observasi
          </dt>
          <dd className="mt-1 font-mono text-sm font-bold">
            {formatDuration(row.observed_seconds)}
          </dd>
        </div>
      </dl>
      <div className="max-h-[420px] overflow-x-auto overflow-y-auto">
        <table className="w-full table-fixed text-left text-xs">
          <caption className="sr-only">
            Uptime, durasi down, dan jumlah kejadian per tanggal untuk{" "}
            {row.name}
          </caption>
          <thead className="sticky top-0 z-10 bg-card font-mono text-[10px] tracking-wider text-muted-foreground uppercase shadow-[0_2px_0_var(--border)]">
            <tr>
              <th className="w-[24%] px-3 py-3" scope="col">
                Tanggal
              </th>
              <th className="w-[25%] px-2 py-3 text-right" scope="col">
                Uptime
              </th>
              <th className="w-[34%] px-2 py-3 text-right" scope="col">
                Down
              </th>
              <th className="w-[17%] px-2 py-3 text-right" scope="col">
                Jml
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/25">
            {row.days.map((day) => (
              <tr
                className="transition-colors hover:bg-muted/60"
                key={day.date}
              >
                <th
                  className="px-3 py-3 font-mono font-medium whitespace-nowrap"
                  scope="row"
                >
                  <time dateTime={day.date}>{formatDate(day.date)}</time>
                </th>
                <td className="px-2 py-3 text-right font-mono tabular-nums">
                  {day.uptime_pct === null
                    ? "—"
                    : `${day.uptime_pct.toFixed(2)}%`}
                </td>
                <td className="px-2 py-3 text-right font-mono break-words tabular-nums">
                  {formatDuration(day.down_seconds)}
                  {day.excluded_down_seconds > 0 ? (
                    <span className="block text-[10px] text-muted-foreground">
                      +{formatDuration(day.excluded_down_seconds)} non-SLA
                    </span>
                  ) : null}
                </td>
                <td className="px-2 py-3 text-right font-mono tabular-nums">
                  {day.down_events}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
