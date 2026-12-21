"use client"

import { useId } from "react"

import { type Sensor } from "./sensor-types"

export function Sparkline({
  sensor,
  variant = "row",
}: {
  sensor: Sensor
  variant?: "row" | "card"
}) {
  const gradientId = useId()
  const values = sensor.spark?.values ?? []
  if (values.length < 2) {
    return (
      <span className="font-mono text-[11px] text-muted-foreground">
        {variant === "card" ? "Belum cukup sampel untuk grafik tren" : "Min 2 sampel"}
      </span>
    )
  }

  const width = variant === "card" ? 240 : 120
  const height = variant === "card" ? 56 : 32
  const padTop = variant === "card" ? 6 : 4
  const padBottom = variant === "card" ? 6 : 4
  const usableHeight = height - padTop - padBottom

  const min = Math.min(...values)
  const max = Math.max(...values)
  const isFlat = max === min
  const range = max - min || 1

  const coords = values.map((value, index) => {
    const x = (index / (values.length - 1)) * width
    const y = isFlat
      ? padTop + usableHeight / 2
      : padTop + usableHeight - ((value - min) / range) * usableHeight
    return { x, y }
  })

  const linePath = coords
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ")
  const areaPath = `${linePath} L${width},${height - 1} L0,${height - 1} Z`
  const last = coords[coords.length - 1]

  const tone =
    sensor.status === "down"
      ? "text-destructive"
      : sensor.status === "warning"
        ? "text-warning"
        : sensor.status === "up"
          ? "text-success"
          : "text-info"

  const unit = sensor.spark?.unit ?? ""

  return (
    <svg
      aria-label={`Tren 30 menit, minimum ${min}, maksimum ${max}${unit ? ` ${unit}` : ""}`}
      className={`${variant === "card" ? "h-14 w-full" : "h-8 w-28"} overflow-visible ${tone}`}
      preserveAspectRatio={variant === "card" ? "none" : undefined}
      role="img"
      viewBox={`0 0 ${width} ${height}`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={0.22} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={0.01} />
        </linearGradient>
      </defs>
      <line
        stroke="var(--border)"
        strokeDasharray="2 3"
        strokeOpacity={0.22}
        x1="0"
        x2={width}
        y1={height - 1}
        y2={height - 1}
      />
      <path d={areaPath} fill={`url(#${gradientId})`} />
      <path
        d={linePath}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={variant === "card" ? 2 : 1.75}
        vectorEffect="non-scaling-stroke"
      />
      {variant === "row" ? (
        <circle
          cx={last.x}
          cy={last.y}
          fill="currentColor"
          r="2.25"
        />
      ) : null}
    </svg>
  )
}
