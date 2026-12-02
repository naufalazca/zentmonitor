"use client"

import { AlertTriangleIcon, ClockIcon } from "lucide-react"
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

export const INTERVAL_OPTIONS = [
  { label: "1 menit", value: 60 },
  { label: "5 menit", value: 300 },
  { label: "10 menit", value: 600 },
] as const

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

export function defaultBucketForRange(rangeMs: number): number {
  return rangeMs <= 6 * HOUR ? 60 : 300
}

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

export function MetricRangeControls({
  rangeMs,
  bucketSeconds,
  effectiveBucketSeconds,
  onRangeChange,
  onBucketChange,
  disabled = false,
  idPrefix = "graph",
}: {
  rangeMs: number
  bucketSeconds: number
  effectiveBucketSeconds?: number
  onRangeChange: (ms: number) => void
  onBucketChange: (seconds: number) => void
  disabled?: boolean
  idPrefix?: string
}) {
  const clamped =
    effectiveBucketSeconds !== undefined &&
    effectiveBucketSeconds !== bucketSeconds
  const rangeLabel =
    RANGE_OPTIONS.find((option) => option.value === rangeMs)?.label ?? "1 jam"
  const intervalLabel =
    INTERVAL_OPTIONS.find((option) => option.value === bucketSeconds)?.label ??
    "1 menit"
  const rangeLabelId = `${idPrefix}-range-label`
  const intervalLabelId = `${idPrefix}-interval-label`

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/40 p-1 shadow-sm backdrop-blur">
        <ClockIcon
          className="ml-1.5 size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span
          id={rangeLabelId}
          className="pl-1 text-xs font-medium text-muted-foreground"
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
            className="h-7 rounded-full border-0 bg-transparent px-2.5 text-sm font-semibold shadow-none transition-colors hover:bg-background focus-visible:ring-2 data-[size=sm]:h-7"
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
        <span className="h-4 w-px bg-border" aria-hidden="true" />
        <span
          id={intervalLabelId}
          className="pl-1 text-xs font-medium text-muted-foreground"
        >
          Interval
        </span>
        <Select
          value={String(bucketSeconds)}
          onValueChange={(value) => {
            if (value) onBucketChange(Number(value))
          }}
          disabled={disabled}
        >
          <SelectTrigger
            size="sm"
            aria-labelledby={intervalLabelId}
            className="h-7 rounded-full border-0 bg-transparent px-2.5 text-sm font-semibold shadow-none transition-colors hover:bg-background focus-visible:ring-2 data-[size=sm]:h-7"
          >
            <SelectValue>{intervalLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {INTERVAL_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={String(option.value)}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {clamped && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400">
          <AlertTriangleIcon className="size-3.5 shrink-0" aria-hidden="true" />
          Efektif {formatInterval(effectiveBucketSeconds)} · maks ±2000
          point/series
        </span>
      )}
    </div>
  )
}
