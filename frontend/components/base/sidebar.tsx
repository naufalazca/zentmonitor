"use client"

import {
  Activity,
  Bell,
  ChevronDown,
  Gauge,
  Network,
  SlidersHorizontal,
} from "lucide-react"
import Link from "next/link"
import { useState } from "react"

import { cn } from "@/lib/utils"

type SidebarProps = {
  className?: string
}

const submenus = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Graph", href: "/graph" },
  { label: "Availability", href: "#availability" },
  { label: "Incidents", href: "#incidents" },
]

export function Sidebar({ className }: SidebarProps) {
  const [open, setOpen] = useState(true)

  return (
    <aside
      className={cn(
        "hidden min-h-[calc(100svh-4rem)] w-64 shrink-0 border-r bg-background md:block",
        className
      )}
    >
      <nav aria-label="Main navigation" className="flex h-full flex-col p-4">
        <div className="mb-6 px-3">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
            Workspace
          </p>
          <p className="mt-1 text-sm font-medium">Operations</p>
        </div>

        <div className="space-y-1">
          <button
            aria-expanded={open}
            className="flex min-h-11 w-full items-center gap-3 rounded-lg bg-primary/10 px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => setOpen((value) => !value)}
            type="button"
          >
            <Activity aria-hidden="true" className="size-4" />
            <span className="flex-1 text-left">Devices</span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-4 transition-transform",
                !open && "-rotate-90"
              )}
            />
          </button>

          {open && (
            <div className="ml-5 space-y-1 border-l pl-3">
              {submenus.map((item) =>
                item.href.startsWith("/") ? (
                  <Link
                    className="flex min-h-10 items-center rounded-md px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    href={item.href}
                    key={item.label}
                  >
                    {item.label}
                  </Link>
                ) : (
                  <span
                    className="flex min-h-10 items-center justify-between rounded-md px-3 text-sm text-muted-foreground"
                    key={item.label}
                  >
                    {item.label}
                    <span className="text-[10px] tracking-wide uppercase">
                      Soon
                    </span>
                  </span>
                )
              )}
            </div>
          )}

          <div className="my-4 border-t" />
          <p className="px-3 pb-2 text-[11px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
            Monitoring
          </p>
          <span className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground">
            <Gauge aria-hidden="true" className="size-4" />
            Performance
            <span className="ml-auto text-[10px] tracking-wide uppercase">
              Soon
            </span>
          </span>
          <span className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground">
            <Bell aria-hidden="true" className="size-4" />
            Alerts
            <span className="ml-auto text-[10px] tracking-wide uppercase">
              Soon
            </span>
          </span>
          <span className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground">
            <Network aria-hidden="true" className="size-4" />
            Integrations
            <span className="ml-auto text-[10px] tracking-wide uppercase">
              Soon
            </span>
          </span>
        </div>

        <div className="mt-auto border-t pt-4">
          <span className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground">
            <SlidersHorizontal aria-hidden="true" className="size-4" />
            Settings
            <span className="ml-auto text-[10px] tracking-wide uppercase">
              Soon
            </span>
          </span>
        </div>
      </nav>
    </aside>
  )
}
