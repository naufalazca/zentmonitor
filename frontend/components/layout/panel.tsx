import { cn } from "cn"

// Shared section header for dashboard panels: an inverted ink bar (mono index,
// heading, meta, actions) so every widget reads as one console, not a stack of
// unrelated cards.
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
        "flex min-h-14 items-center justify-between gap-3 border-b-2 border-border bg-foreground px-4 py-2.5 text-background",
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="font-mono text-[11px] font-bold tracking-[0.2em] opacity-60"
        >
          {index}
        </span>
        {icon ? (
          <span aria-hidden="true" className="shrink-0 opacity-80">
            {icon}
          </span>
        ) : null}
        <div className="min-w-0">
          <h2 className="truncate font-heading text-sm uppercase tracking-wide">
            {title}
          </h2>
          {meta ? (
            <p className="truncate font-mono text-[10px] opacity-70">{meta}</p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  )
}

export function BarStamp({ children }: { children: React.ReactNode }) {
  return (
    <span className="border-2 border-background/30 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide uppercase">
      {children}
    </span>
  )
}
