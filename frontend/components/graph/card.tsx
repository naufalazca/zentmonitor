import * as React from "react"

import { cn } from "@/lib/utils"

// Card shell for graph-page stats and non-chart blocks. Keep padding off the
// shell so chart bodies and stat bodies can own their own spacing.
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("rounded-xl border bg-background shadow-xs", className)}
      data-slot="card"
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 rounded-t-xl border-b bg-muted/20 px-4 py-3 sm:px-5 sm:py-4",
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
    <div className={cn("p-4", className)} data-slot="card-content" {...props} />
  )
}

type StatCardProps = React.ComponentProps<"div"> & {
  label: React.ReactNode
  value: React.ReactNode
  hint?: React.ReactNode
  valueClassName?: string
}

// Non-graph values (OLT counts, memory, interface status) share this shell so
// a stat never has to be forced through a chart just to look consistent.
function StatCard({
  label,
  value,
  hint,
  valueClassName,
  className,
  children,
  ...props
}: StatCardProps) {
  return (
    <Card
      className={cn("p-4 transition-shadow hover:shadow-md", className)}
      data-slot="stat-card"
      {...props}
    >
      <p className="truncate text-xs font-medium text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "mt-1 text-2xl font-semibold tracking-tight tabular-nums",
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

export { Card, CardContent, CardDescription, CardHeader, CardTitle, StatCard }
