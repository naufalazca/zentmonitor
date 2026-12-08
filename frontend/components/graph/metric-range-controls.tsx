"use client"

import { ClockIcon } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export const RANGE_OPTIONS = [
  { label: "1 jam", value: 60 * 60 * 1000 },
  { label: "6 jam", value: 6 * 60 * 60 * 1000 },
  { label: "12 jam", value: 12 * 60 * 60 * 1000 },
  { label: "1 hari", value: 24 * 60 * 60 * 1000 },
  { label: "3 hari", value: 3 * 24 * 60 * 60 * 1000 },
  { label: "7 hari", value: 7 * 24 * 60 * 60 * 1000 },
  { label: "30 hari", value: 30 * 24 * 60 * 60 * 1000 },
] as const

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

export function formatInterval(seconds: number): string {
  if (seconds >= DAY / 1000) {
    const days = seconds / (DAY / 1000)
    return `${Number.isInteger(days) ? days : days.toFixed(1)} hari`
  }
  if (seconds >= HOUR / 1000) {
    const hours = seconds / (HOUR / 1000)
    return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} jam`
  }
  return `${Math.max(1, Math.round(seconds / 60))} menit`
}

// The interval is not a client choice: the backend derives it from the range so
// a query never returns more than ~2000 points per series, and answers with the
// bucket it actually used in X-Effective-Bucket-Seconds. The control is a
// read-only readout of that header.
export function MetricRangeControls({
  rangeMs,
  intervalSeconds,
  onRangeChange,
  disabled = false,
  idPrefix = "graph",
}: {
  rangeMs: number
  intervalSeconds?: number
  onRangeChange: (ms: number) => void
  disabled?: boolean
  idPrefix?: string
}) {
  const rangeLabel =
    RANGE_OPTIONS.find((option) => option.value === rangeMs)?.label ?? "1 jam"
  const rangeLabelId = `${idPrefix}-range-label`
  const intervalLabelId = `${idPrefix}-interval-label`

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex flex-wrap items-center gap-1 border-2 border-border bg-card px-1 py-0.5 shadow-brutal-sm">
        <ClockIcon
          className="ml-1.5 size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span
          id={rangeLabelId}
          className="pl-1 font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase"
        >
          Rentang
        </span>
        <Select
          value={String(rangeMs)}
          onValueChange={(value) => {
            if (value) onRangeChange(Number(value))
          }}
          disabled={disabled}
        >
          <SelectTrigger
            size="sm"
            aria-labelledby={rangeLabelId}
            className="h-7 rounded-none border-0 bg-transparent px-2.5 font-mono text-sm font-bold shadow-none transition-colors hover:bg-muted focus-visible:ring-2 data-[size=sm]:h-7"
          >
            <SelectValue>{rangeLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {RANGE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={String(option.value)}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="h-5 w-0.5 bg-border" aria-hidden="true" />
        <span
          id={intervalLabelId}
          className="pl-1 font-mono text-[10px] font-bold tracking-wider text-muted-foreground uppercase"
        >
          Interval
        </span>
        <span
          aria-labelledby={intervalLabelId}
          className="px-2.5 font-mono text-sm font-bold tabular-nums"
        >
          {intervalSeconds ? formatInterval(intervalSeconds) : "otomatis"}
        </span>
      </div>
    </div>
  )
}
