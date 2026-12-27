import { Header } from "@/components/layout/header"
import { PushAlert } from "@/components/layout/push-alert"
import { Sidebar } from "@/components/layout/sidebar"
import { cn } from "@/lib/utils"

// PageLayout is the shell every authed page shares: header, sidebar, and the
// one padded content column. Keeping it here means page width and gutters only
// live in one place.
export function PageLayout({
  children,
  mainClassName,
  contentClassName,
}: {
  children: React.ReactNode
  mainClassName?: string
  contentClassName?: string
}) {
  return (
    <div className="min-h-svh">
      <PushAlert />
      <Header />
      <div className="flex">
        <Sidebar />
        <main
          className={cn(
            "min-w-0 flex-1 px-4 py-8 sm:px-8 lg:px-10",
            mainClassName
          )}
        >
          <div
            className={cn(
              "mx-auto w-full max-w-[1600px] space-y-8",
              contentClassName
            )}
          >
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string
  description: string
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between",
        className
      )}
    >
      <div>
        <h1 className="font-heading text-3xl leading-none uppercase tracking-tight">
          {title}
        </h1>
        <p className="mt-2 font-mono text-xs text-muted-foreground">
          {description}
        </p>
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  )
}
