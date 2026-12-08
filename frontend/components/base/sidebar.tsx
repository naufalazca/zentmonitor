"use client"

import {
  Activity,
  Bell,
  Building2,
  ChevronDown,
  Gauge,
  KeyRound,
  Network,
  PanelLeftOpen,
  SlidersHorizontal,
  TriangleAlert,
  Users,
  X,
} from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"

import { useSession } from "@/hooks/use-session"
import { cn } from "@/lib/utils"

type SidebarProps = {
  className?: string
}

const submenus = [
  { label: "Daftar device", href: "/devices" },
  { label: "Sensor", href: "/sensor" },
  { label: "Ketersediaan", href: "/availability" },
  { label: "Insiden", href: "/incidents", managerOnly: true },
]

const itemBase =
  "relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:bg-primary/10 aria-[current=page]:font-semibold aria-[current=page]:text-primary"

const subItemBase =
  "relative flex min-h-10 items-center rounded-md px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:bg-muted/70 aria-[current=page]:font-semibold aria-[current=page]:text-primary"

const soonBadge =
  "ml-auto rounded-full border border-border px-2 py-0.5 font-mono text-[10px] tracking-wide text-muted-foreground uppercase"

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-3 pb-2 font-mono text-[11px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
      {children}
    </p>
  )
}

function SoonItem({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground">
      {icon}
      {label}
      <span className={soonBadge}>Segera</span>
    </span>
  )
}

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname()
  const deviceActive = submenus.some(
    (item) => item.href.startsWith("/") && pathname === item.href
  )
  const [open, setOpen] = useState(true)
  const session = useSession()
  const canSeeCredentials = session?.role !== "client"
  const canManageUsers = session?.role === "superadmin"
  const canManageIncidents =
    session?.role === "superadmin" || session?.role === "manager"

  return (
    <nav aria-label="Navigasi utama" className="flex h-full flex-col p-6">
      <div className="space-y-1.5">
        <Link
          aria-current={pathname === "/dashboard" ? "page" : undefined}
          className={itemBase}
          href="/dashboard"
          onClick={onNavigate}
        >
          <Gauge aria-hidden="true" className="size-4" />
          Dashboard
        </Link>

        <button
          aria-expanded={open}
          className={cn(
            itemBase,
            "w-full",
            deviceActive && "bg-primary/10 font-semibold text-primary"
          )}
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          <Activity aria-hidden="true" className="size-4" />
          <span className="flex-1 text-left">Device</span>
          <ChevronDown
            aria-hidden="true"
            className={cn("size-4 transition-transform", !open && "-rotate-90")}
          />
        </button>

        {/* Collapsed rows stay in the DOM only to animate; inert keeps them
            out of the tab order and away from screen readers. */}
        <div
          aria-hidden={!open}
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-300 ease-out",
            open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          )}
          inert={!open}
        >
          <div className="ml-5 overflow-hidden border-l border-border pl-3">
            <div className="space-y-1.5 py-1">
            {submenus
              .filter((item) => !item.managerOnly || canManageIncidents)
              .map((item) =>
                item.href.startsWith("/") ? (
                  <Link
                    aria-current={pathname === item.href ? "page" : undefined}
                    className={subItemBase}
                    href={item.href}
                    key={item.label}
                    onClick={onNavigate}
                  >
                    {item.label}
                  </Link>
                ) : (
                  <span
                    className="flex min-h-10 items-center justify-between rounded-md px-3 text-sm text-muted-foreground"
                    key={item.label}
                  >
                    {item.label}
                    <span className={soonBadge}>Segera</span>
                  </span>
                )
              )}
            </div>
          </div>
        </div>

        {canSeeCredentials ? (
          <Link
            aria-current={pathname === "/credentials" ? "page" : undefined}
            className={itemBase}
            href="/credentials"
            onClick={onNavigate}
          >
            <KeyRound aria-hidden="true" className="size-4" />
            Kredensial
          </Link>
        ) : null}

        {canManageUsers ? (
          <Link
            aria-current={pathname === "/users" ? "page" : undefined}
            className={itemBase}
            href="/users"
            onClick={onNavigate}
          >
            <Users aria-hidden="true" className="size-4" />
            Pengguna
          </Link>
        ) : null}

        {canManageUsers ? (
          <Link
            aria-current={pathname === "/corporates" ? "page" : undefined}
            className={itemBase}
            href="/corporates"
            onClick={onNavigate}
          >
            <Building2 aria-hidden="true" className="size-4" />
            Korporat
          </Link>
        ) : null}

        <div className="my-4 border-t border-border" />
        <SectionLabel>Pemantauan</SectionLabel>
        {canManageUsers ? (
          <Link
            aria-current={pathname === "/monitoring" ? "page" : undefined}
            className={itemBase}
            href="/monitoring"
            onClick={onNavigate}
          >
            <Gauge aria-hidden="true" className="size-4" />
            Monitoring
          </Link>
        ) : null}
        {canManageIncidents ? (
          <Link
            aria-current={pathname === "/problems" ? "page" : undefined}
            className={itemBase}
            href="/problems"
            onClick={onNavigate}
          >
            <TriangleAlert aria-hidden="true" className="size-4" />
            Log Masalah
          </Link>
        ) : null}
        <SoonItem
          icon={<Bell aria-hidden="true" className="size-4" />}
          label="Peringatan"
        />
        <SoonItem
          icon={<Network aria-hidden="true" className="size-4" />}
          label="Integrasi"
        />
      </div>

      <div className="mt-auto border-t border-border pt-4">
        {canManageUsers ? (
          <Link
            aria-current={pathname === "/settings" ? "page" : undefined}
            className={itemBase}
            href="/settings"
            onClick={onNavigate}
          >
            <SlidersHorizontal aria-hidden="true" className="size-4" />
            Pengaturan
          </Link>
        ) : null}
      </div>
    </nav>
  )
}

export function Sidebar({ className }: SidebarProps) {
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    if (!mobileOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false)
    }
    document.addEventListener("keydown", onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.removeEventListener("keydown", onKey)
      document.body.style.overflow = previous
    }
  }, [mobileOpen])

  return (
    <>
      <aside
        className={cn(
          "hidden sticky top-[72px] h-[calc(100svh-72px)] w-64 shrink-0 overflow-y-auto border-r border-sidebar-border bg-sidebar/80 backdrop-blur-xl md:block",
          className
        )}
      >
        <SidebarNav />
      </aside>

      <button
        aria-controls="mobile-sidebar"
        aria-expanded={mobileOpen}
        aria-label="Buka navigasi"
        className="fixed top-1/2 left-0 z-40 flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-r-lg border border-l-0 border-border bg-background py-3 pr-2 pl-1.5 font-mono text-[10px] font-medium tracking-wide text-muted-foreground uppercase shadow-sm transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:hidden"
        onClick={() => setMobileOpen(true)}
        type="button"
      >
        <PanelLeftOpen aria-hidden="true" className="size-4" />
        <span className="[writing-mode:vertical-rl]">Menu</span>
      </button>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            aria-hidden="true"
            className="animate-fade-in absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            aria-label="Navigasi utama"
            className="animate-[sidebar-in_0.3s_cubic-bezier(0.16,1,0.3,1)_both] absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-sidebar-border bg-sidebar shadow-xl"
            id="mobile-sidebar"
          >
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <p className="font-mono text-sm font-semibold">Navigasi</p>
              <button
                aria-label="Tutup navigasi"
                className="flex size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => setMobileOpen(false)}
                type="button"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <SidebarNav onNavigate={() => setMobileOpen(false)} />
            </div>
          </aside>
        </div>
      )}
    </>
  )
}
