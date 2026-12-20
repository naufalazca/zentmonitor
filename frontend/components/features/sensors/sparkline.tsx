"use client"

import { type Sensor } from "./sensor-types"

export function Sparkline({ sensor }: { sensor: Sensor }) {
  const values = sensor.spark?.values ?? []
  if (values.length < 2)
    return (
      <span className="text-xs text-muted-foreground">Tidak ada grafik</span>
    )
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const points = values
    .map(
      (value, index) =>
        `${(index / (values.length - 1)) * 120},${30 - ((value - min) / range) * 26}`
    )
    .join(" ")
  const down = sensor.status === "down"
  const tone = down ? "text-destructive" : "text-success"
  return (
    <svg
      aria-label={`Tren 30 menit, minimum ${min}, maksimum ${max} ${sensor.spark?.unit ?? ""}`}
      className={`h-9 w-32 overflow-visible ${tone}`}
      role="img"
      viewBox="0 0 120 32"
    >
      <path
        d="M0 30H120"
        fill="none"
        stroke="currentColor"
        strokeOpacity=".2"
      />
      <polyline
        fill="none"
        points={points}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.75"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
