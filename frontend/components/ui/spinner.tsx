import { LoaderCircle } from "lucide-react"
import { cn } from "cn"

export function Spinner({ className }: { className?: string }) {
  return (
    <LoaderCircle
      aria-hidden="true"
      className={cn("size-4 shrink-0 animate-spin", className)}
    />
  )
}

/** Card-sized loading placeholder: spinner + label, announced to screen readers. */
export function LoadingState({
  label,
  className,
}: {
  label: string
  className?: string
}) {
  return (
    <div
      aria-busy="true"
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-none border-2 border-border bg-card p-10 font-mono text-sm text-muted-foreground shadow-brutal",
        className
      )}
      role="status"
    >
      <Spinner className="size-5 text-primary" />
      <span>{label}</span>
    </div>
  )
}

/** Inline loading text for tight layouts (table cells, headers, chart bodies). */
export function LoadingText({
  label,
  className,
}: {
  label: string
  className?: string
}) {
  return (
    <span
      aria-busy="true"
      className={cn("inline-flex items-center gap-2", className)}
      role="status"
    >
      <Spinner />
      {label}
    </span>
  )
}
