"use client"

import { formatWithUnit } from "./chart-utils"

// Tooltip that says so when the hovered timestamp has no samples (a gap), and
// otherwise lists the visible series values.
export function ChartTooltip({
  units,
  formatLabel,
  active,
  payload,
  label,
}: {
  units: Record<string, string>
  formatLabel: (value: number) => string
  active?: boolean
  payload?: readonly {
    name?: string
    value?: number
    color?: string
    dataKey?: string | number
  }[]
  label?: number | string
}) {
  if (!active) return null
  const rows = (payload ?? []).filter(
    (item) =>
      item.value !== null &&
      item.value !== undefined &&
      Number.isFinite(Number(item.value)) &&
      !String(item.dataKey ?? "").startsWith("__gap")
  )
  return (
    <div
      className="border-2 border-border bg-popover px-2.5 py-2 font-mono text-xs text-popover-foreground shadow-brutal"
      style={{
        maxWidth: "min(280px, calc(100vw - 48px))",
        overflowWrap: "anywhere",
      }}
    >
      <p className="mb-1 border-b-2 border-border pb-1 font-bold text-muted-foreground">
        {formatLabel(Number(label))}
      </p>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">Data tidak tersedia</p>
      ) : (
        rows.map((item, index) => (
          <div
            className="flex items-center justify-between gap-3 py-0.5"
            key={String(item.dataKey ?? index)}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 border border-border"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate">{item.name}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              {formatWithUnit(
                Number(item.value),
                units[String(item.dataKey ?? "")] ?? ""
              )}
            </span>
          </div>
        ))
      )}
    </div>
  )
}
