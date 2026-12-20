"use client"

export function BoardSkeleton() {
  return (
    <div aria-busy="true" className="space-y-6" role="status">
      <div className="h-36 animate-pulse border-2 border-border bg-card shadow-brutal" />
      <div className="grid overflow-hidden border-2 border-border bg-card shadow-brutal-lg lg:grid-cols-[7fr_5fr]">
        <div className="h-80 animate-pulse p-7" />
        <div className="h-48 animate-pulse border-t-2 border-border bg-muted lg:h-auto lg:border-t-0 lg:border-l-2" />
      </div>
      <div className="h-[520px] animate-pulse border-2 border-border bg-card shadow-brutal" />
      <span className="sr-only">Memuat ketersediaan…</span>
    </div>
  )
}
