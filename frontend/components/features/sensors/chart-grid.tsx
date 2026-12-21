"use client"

import { useSyncExternalStore } from "react"

import { type SeriesStat } from "@/lib/api"
import { type ChartSpec } from "./chart-types"
import { ChartCard } from "./chart-card"

function isFinePointer() {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches
}

function subscribePointerChange(onChange: () => void) {
  const query = window.matchMedia("(hover: hover) and (pointer: fine)")
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

export function ChartGrid({
  charts,
  stats,
  className = "xl:grid-cols-2",
}: {
  charts: ChartSpec[]
  stats?: SeriesStat[]
  className?: string
}) {
  // Fine pointers get hover; touch screens get tap-to-pin so the tooltip stays
  // readable instead of disappearing under the finger.
  const hover = useSyncExternalStore(
    subscribePointerChange,
    isFinePointer,
    () => true
  )
  if (!charts.length) return null
  return (
    <div className={`grid gap-6 ${className}`}>
      {charts.map(
        ({ name, chart, stats: chartStats, subtitle, down, range, notBefore }) => (
          <ChartCard
            chart={chart}
            down={down}
            hover={hover}
            key={name}
            name={name}
            notBefore={notBefore}
            range={range}
            subtitle={subtitle}
            stats={chartStats ?? stats}
          />
        )
      )}
    </div>
  )
}
