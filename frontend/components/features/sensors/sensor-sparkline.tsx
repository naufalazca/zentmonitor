"use client"

import { useId } from "react"

import { type SensorVisualState } from "./sensor-ui"

type SparkTone = SensorVisualState | "info"

const strokeColors: Record<SparkTone, string> = {
  up: "var(--success)",
  down: "var(--destructive)",
  warning: "var(--warning)",
  stale: "var(--warning)",
  info: "var(--info)",
  unknown: "var(--muted-foreground)",
}

export function SensorSparkline({
  values,
  tone = "info",
  width = 96,
  height = 26,
  fillWidth = false,
  className,
}: {
  values?: number[]
  tone?: SparkTone
  width?: number
  height?: number
  fillWidth?: boolean
  className?: string
}) {
  const gradId = useId()
  const clean = (values ?? []).filter((value) => Number.isFinite(value))
  const color = strokeColors[tone]
  const svgClass = fillWidth
    ? `block h-full w-full ${className ?? ""}`
    : `block shrink-0 ${className ?? ""}`

  if (clean.length < 2) {
    const mid = height / 2
    return (
      <svg
        aria-hidden="true"
        className={svgClass}
        height={height}
        preserveAspectRatio={fillWidth ? "none" : undefined}
        viewBox={`0 0 ${width} ${height}`}
        width={fillWidth ? undefined : width}
      >
        <line
          stroke="var(--muted-foreground)"
          strokeDasharray="3 3"
          strokeOpacity="0.45"
          strokeWidth="1.25"
          x1="0"
          x2={width}
          y1={mid}
          y2={mid}
        />
      </svg>
    )
  }

  const padY = 2.5
  let min = clean[0]
  let max = clean[0]
  for (let i = 1; i < clean.length; i++) {
    if (clean[i] < min) min = clean[i]
    if (clean[i] > max) max = clean[i]
  }
  const span = max - min
  const usableH = height - padY * 2
  const stepX = width / (clean.length - 1)

  const coords = clean.map((value, index) => {
    const x = Number((index * stepX).toFixed(1))
    const y =
      span === 0
        ? Number((height / 2).toFixed(1))
        : Number((padY + (1 - (value - min) / span) * usableH).toFixed(1))
    return `${x},${y}`
  })

  const linePoints = coords.join(" ")
  const areaPoints = `0,${height} ${linePoints} ${width},${height}`
  const lastPoint = coords[coords.length - 1].split(",")

  return (
    <svg
      aria-hidden="true"
      className={svgClass}
      height={height}
      preserveAspectRatio={fillWidth ? "none" : undefined}
      viewBox={`0 0 ${width} ${height}`}
      width={fillWidth ? undefined : width}
    >
      <defs>
        <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <polygon fill={`url(#${gradId})`} points={areaPoints} />
      <polyline
        fill="none"
        points={linePoints}
        stroke={color}
        strokeLinejoin="round"
        strokeWidth="1.75"
        vectorEffect="non-scaling-stroke"
      />
      {!fillWidth && (
        <circle
          cx={lastPoint[0]}
          cy={lastPoint[1]}
          fill={color}
          r="2.2"
        />
      )}
    </svg>
  )
}
