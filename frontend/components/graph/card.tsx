import * as React from "react"
import { ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"

// Card shell for graph-page stats and non-chart blocks. Keep padding off the
// shell so chart bodies and stat bodies can own their own spacing. The hard
// offset shadow is the neubrutal depth cue; no border radius anywhere.
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "brutal-card rounded-none",
        className
      )}
      data-slot="card"
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 border-b-2 border-border bg-muted px-5 py-4",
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
      className={cn(
        "min-w-0 truncate font-heading text-sm font-normal uppercase tracking-wide",
        className
      )}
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

// One grid for every stat-card board (interfaces, health, sensors, memory,
// OLT, system) so columns and gaps never differ from section to section.
export const statCardGrid =
  "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"

type StatStatus = "success" | "destructive" | "warning"

// Status tints surface, value, and badge together so state reads at a glance;
// every status also has a text label, never color alone.
const statusStyles: Record<
  StatStatus,
  { card: string; bar: string; badge: string; value: string }
> = {
  success: {
    card: "border-success bg-success/[0.12]",
    bar: "bg-success",
    badge: "border-success bg-success/15 text-success",
    value: "text-success",
  },
  destructive: {
    card: "border-destructive bg-destructive/[0.1]",
    bar: "bg-destructive",
    badge: "border-destructive bg-destructive/15 text-destructive",
    value: "text-destructive",
  },
  warning: {
    card: "border-warning bg-warning/[0.1]",
    bar: "bg-warning",
    badge: "border-warning bg-warning/15 text-warning",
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
// Most of these tiles are not controls, so no hover affordance here; the
// sensor grid adds its own hover on the tile button.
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
        "relative overflow-hidden p-5",
        s ? s.card : "",
        className
      )}
      data-slot="stat-card"
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-x-0 top-0 h-1",
          s ? s.bar : "bg-primary"
        )}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="truncate font-mono text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
          {label}
        </p>
        {badge ? (
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 border px-2 py-0.5 font-mono text-[11px] font-semibold",
              s ? s.badge : "border-border bg-card text-muted-foreground"
            )}
          >
            <span
              aria-hidden="true"
              className="size-1.5 rounded-none bg-current"
            />
            {badge}
          </span>
        ) : null}
      </div>
      <p
        className={cn(
          "mt-1.5 font-heading text-3xl leading-none tracking-tight tabular-nums",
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

// A binary state ("OK"/"Fail", "UP"/"DOWN") is one word; a whole tile for it
// made four states fill a row of 133px cards that repeated the same timestamp.
// Pills keep many states on one scannable line, and the state is spelled in
// text next to the dot so colour never carries it alone.
export type StatusPill = {
  key: string
  label: React.ReactNode
  value: React.ReactNode
  note?: React.ReactNode
  status?: StatStatus
}

// Failures sort first so the eye lands on the problem; the healthy majority
// collapses behind a native <details> (no JS, keyboard-operable) so the row
// stays one line at rest. When nothing is wrong the whole block is one green
// summary line instead of a wall of identical OK pills.
function StatusPills({
  pills,
  className,
}: {
  pills: StatusPill[]
  className?: string
}) {
  const rank: Record<StatStatus, number> = {
    destructive: 0,
    warning: 1,
    success: 2,
  }
  const problems = pills
    .filter((pill) => pill.status && pill.status !== "success")
    .sort((a, b) => rank[a.status!] - rank[b.status!])
  const normal = pills.filter(
    (pill) => !pill.status || pill.status === "success"
  )

  const renderPill = (pill: StatusPill) => {
    const s = pill.status ? statusStyles[pill.status] : null
    return (
      <span
        className={cn(
          "inline-flex min-h-9 items-center gap-2 border px-3.5 font-mono text-xs font-semibold",
          s ? s.card : "border-border bg-card text-muted-foreground"
        )}
        key={pill.key}
      >
        <span
          aria-hidden="true"
          className={cn(
            "size-2 shrink-0 rounded-none",
            s ? s.bar : "bg-muted-foreground/40"
          )}
        />
        <span className="text-muted-foreground">{pill.label}</span>
        {pill.note ? (
          <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
            {pill.note}
          </span>
        ) : null}
        <span
          className={cn(
            "shrink-0 font-semibold tabular-nums",
            s?.value ?? "text-foreground"
          )}
        >
          {pill.value}
        </span>
      </span>
    )
  }

  return (
    <div className={cn("space-y-2", className)} data-slot="status-pills">
      {problems.length ? (
        <div className="flex flex-wrap gap-2">{problems.map(renderPill)}</div>
      ) : null}
      {normal.length ? (
        <details className="group">
          <summary
            className={cn(
              "inline-flex min-h-9 cursor-pointer list-none items-center gap-2 border px-3.5 font-mono text-xs font-semibold select-none [&::-webkit-details-marker]:hidden",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              problems.length
                ? "border-border bg-card text-muted-foreground hover:bg-muted"
                : "border-success bg-success/[0.12] text-success"
            )}
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-none bg-success"
            />
            {problems.length
              ? `${normal.length} lainnya normal`
              : `Semua ${normal.length} normal`}
            <ChevronDown
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="mt-2 flex flex-wrap gap-2">{normal.map(renderPill)}</div>
        </details>
      ) : null}
    </div>
  )
}

export {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  StatCard,
  StatusPills,
}
