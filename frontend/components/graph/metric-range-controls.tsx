"use client"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export const RANGE_OPTIONS = [
  { label: "1h", value: 60 * 60 * 1000 },
  { label: "6h", value: 6 * 60 * 60 * 1000 },
  { label: "12h", value: 12 * 60 * 60 * 1000 },
  { label: "24h", value: 24 * 60 * 60 * 1000 },
  { label: "3d", value: 3 * 24 * 60 * 60 * 1000 },
  { label: "7d", value: 7 * 24 * 60 * 60 * 1000 },
  { label: "30d", value: 30 * 24 * 60 * 60 * 1000 },
] as const

export const INTERVAL_OPTIONS = [
  { label: "1m", value: 60 },
  { label: "5m", value: 300 },
  { label: "10m", value: 600 },
] as const

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

export function defaultBucketForRange(rangeMs: number): number {
  return rangeMs <= 6 * HOUR ? 60 : 300
}

export function formatInterval(seconds: number): string {
  if (seconds >= DAY / 1000) {
    const days = seconds / (DAY / 1000)
    return `${Number.isInteger(days) ? days : days.toFixed(1)}d`
  }
  if (seconds >= HOUR / 1000) {
    const hours = seconds / (HOUR / 1000)
    return `${Number.isInteger(hours) ? hours : hours.toFixed(1)}h`
  }
  return `${Math.max(1, Math.round(seconds / 60))}m`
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
    RANGE_OPTIONS.find((option) => option.value === rangeMs)?.label ?? "1h"
  const intervalLabel =
    INTERVAL_OPTIONS.find((option) => option.value === bucketSeconds)?.label ??
    "1m"
  const rangeLabelId = `${idPrefix}-range-label`
  const intervalLabelId = `${idPrefix}-interval-label`

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-2 text-sm font-medium">
          <span id={rangeLabelId}>Range</span>
          <Select
            value={String(rangeMs)}
            onValueChange={(value) => {
              if (value) onRangeChange(Number(value))
            }}
            disabled={disabled}
          >
            <SelectTrigger aria-labelledby={rangeLabelId}>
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
        </div>
        <div className="grid gap-2 text-sm font-medium">
          <span id={intervalLabelId}>Interval</span>
          <Select
            value={String(bucketSeconds)}
            onValueChange={(value) => {
              if (value) onBucketChange(Number(value))
            }}
            disabled={disabled}
          >
            <SelectTrigger aria-labelledby={intervalLabelId}>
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
      </div>
      {clamped && (
        <p className="text-xs text-muted-foreground">
          Efektif: {formatInterval(effectiveBucketSeconds)} — disesuaikan agar
          ±2000 point/series.
        </p>
      )}
    </div>
  )
}
