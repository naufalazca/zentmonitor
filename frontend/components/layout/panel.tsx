import { cn } from "cn"

// Shared section header for dashboard panels: flat Swiss-editorial brutal bar
// with an inverted index stamp and crisp bottom rule, keeping the masthead as
// the only heavy surface on the board.
export function PanelBar({
  index,
  title,
  meta,
  icon,
  actions,
  className,
}: {
  index: string
  title: string
  meta?: string
  icon?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b-2 border-border bg-card px-4 py-2.5 text-foreground",
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden="true"
          className="shrink-0 bg-foreground px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-[0.12em] text-background tabular-nums"
        >
          {index}
        </span>
        {icon ? (
          <span aria-hidden="true" className="shrink-0 text-muted-foreground">
            {icon}
          </span>
        ) : null}
        <div className="min-w-0">
          <h2 className="truncate font-sans text-sm font-bold tracking-tight">
            {title}
          </h2>
          {meta ? (
            <p className="truncate text-xs text-muted-foreground">{meta}</p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  )
}

export function BarStamp({ children }: { children: React.ReactNode }) {
  return (
    <span className="border-2 border-border/40 bg-muted px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide text-foreground uppercase tabular-nums">
      {children}
    </span>
  )
}
