import * as React from "react"

import { cn } from "@/lib/utils"

// Card shell for graph-page stats and non-chart blocks. Keep padding off the
// shell so chart bodies and stat bodies can own their own spacing.
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("rounded-xl bg-card border border-border", className)}
      data-slot="card"
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 rounded-t-xl border-b border-border bg-muted/20 px-5 py-4",
        className
      )}
      data-slot="card-header"
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <h2
      className={cn("min-w-0 truncate font-semibold", className)}
      data-slot="card-title"
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      className={cn("shrink-0 text-xs text-muted-foreground", className)}
      data-slot="card-description"
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div className={cn("p-5", className)} data-slot="card-content" {...props} />
  )
}

type StatStatus = "success" | "destructive" | "warning"

// Status tints surface, value, and badge together so state reads at a glance;
// every status also has a text label, never color alone.
const statusStyles: Record<
  StatStatus,
  { card: string; bar: string; badge: string; value: string }
> = {
  success: {
    card: "border-success/25 bg-success/[0.07] hover:bg-success/[0.12]",
    bar: "bg-success",
    badge: "bg-success/15 text-success",
    value: "text-success",
  },
  destructive: {
    card: "border-destructive/25 bg-destructive/[0.07] hover:bg-destructive/[0.12]",
    bar: "bg-destructive",
    badge: "bg-destructive/15 text-destructive",
    value: "text-destructive",
  },
  warning: {
    card: "border-warning/25 bg-warning/[0.07] hover:bg-warning/[0.12]",
    bar: "bg-warning",
    badge: "bg-warning/15 text-warning",
    value: "text-warning",
  },
}

type StatCardProps = React.ComponentProps<"div"> & {
  label: React.ReactNode
  value: React.ReactNode
  hint?: React.ReactNode
  badge?: React.ReactNode
  status?: StatStatus
  valueClassName?: string
}

// Non-graph values (OLT counts, memory, interface status) share this shell so
// a stat never has to be forced through a chart just to look consistent.
function StatCard({
  label,
  value,
  hint,
  badge,
  status,
  valueClassName,
  className,
  children,
  ...props
}: StatCardProps) {
  const s = status ? statusStyles[status] : null
  return (
    <Card
      className={cn(
        "relative overflow-hidden p-5 transition-all duration-200 hover:shadow-md",
        s ? s.card : "bg-card/60",
        className
      )}
      data-slot="stat-card"
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-x-0 top-0 h-0.5",
          s ? s.bar : "bg-primary/40"
        )}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-xs font-medium text-muted-foreground">
          {label}
        </p>
        {badge ? (
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold",
              s ? s.badge : "bg-muted text-muted-foreground"
            )}
          >
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-current"
            />
            {badge}
          </span>
        ) : null}
      </div>
      <p
        className={cn(
          "mt-1.5 font-mono text-2xl font-semibold tracking-tight tabular-nums",
          s?.value,
          valueClassName
        )}
      >
        {value}
      </p>
      {hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      ) : null}
      {children}
    </Card>
  )
}

// Tiny trend line for stat cards. Non-interactive, no axes — just shape.
function Sparkline({
  values,
  className,
  stroke = "var(--chart-1)",
}: {
  values: number[]
  className?: string
  stroke?: string
}) {
  const clean = values.filter((value) => Number.isFinite(value))
  if (clean.length < 2) return null
  const min = Math.min(...clean)
  const max = Math.max(...clean)
  const span = max - min || 1
  const width = 100
  const height = 28
  const points = clean
    .map((value, index) => {
      const x = (index / (clean.length - 1)) * width
      const y = height - ((value - min) / span) * height
      return `${x.toFixed(2)},${y.toFixed(2)}`
    })
    .join(" ")
  return (
    <svg
      aria-hidden="true"
      className={className}
      preserveAspectRatio="none"
      viewBox={`0 0 ${width} ${height}`}
    >
      <polyline
        fill="none"
        points={points}
        stroke={stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Sparkline,
  StatCard,
}
