"use client"

import {
  Activity,
  Bell,
  Building2,
  ChartLine,
  ChevronDown,
  Gauge,
  KeyRound,
  Network,
  PanelLeftOpen,
  SlidersHorizontal,
  TriangleAlert,
  Truck,
  Users,
  Waypoints,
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
  { label: "Ketersediaan", href: "/availability" },
  { label: "Insiden", href: "/incidents", managerOnly: true },
  { label: "SLA", href: "/sla", managerOnly: true },
]

// Active nav items get the same ink frame + offset shadow as buttons, so
// "where am I" reads like a pressed stamp rather than a tinted row.
const itemBase =
  "relative flex min-h-11 items-center gap-3 rounded-none border-2 border-transparent px-3 text-sm font-semibold text-foreground transition-[background-color,border-color,box-shadow,transform] duration-100 hover:border-border hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:border-border aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground aria-[current=page]:shadow-brutal-sm"

const subItemBase =
  "relative flex min-h-10 items-center rounded-none border-2 border-transparent px-3 text-sm font-medium text-foreground transition-colors hover:border-border hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:border-border aria-[current=page]:bg-card aria-[current=page]:font-semibold"

const soonBadge =
  "ml-auto border-2 border-border bg-card px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wide text-muted-foreground uppercase"

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-3 pb-2 font-mono text-[10px] font-bold tracking-[0.2em] text-muted-foreground uppercase">
      {children}
    </p>
  )
}

function SoonItem({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="flex min-h-11 items-center gap-3 px-3 text-sm text-muted-foreground">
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
  // Manager needs Pengaturan too: push opt-in lives there.
  const canSeeSettings = canManageUsers || canManageIncidents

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
            deviceActive &&
              "border-border bg-primary text-primary-foreground shadow-brutal-sm"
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
          <div className="ml-5 overflow-hidden border-l-2 border-border pl-3">
            <div className="space-y-1.5 py-1">
              {submenus
                .filter((item) => !item.managerOnly || canManageIncidents)
                .map((item) => (
                  <Link
                    aria-current={pathname === item.href ? "page" : undefined}
                    className={subItemBase}
                    href={item.href}
                    key={item.label}
                    onClick={onNavigate}
                  >
                    {item.label}
                  </Link>
                ))}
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

        {canManageIncidents ? (
          <Link
            aria-current={pathname === "/vendors" ? "page" : undefined}
            className={itemBase}
            href="/vendors"
            onClick={onNavigate}
          >
            <Truck aria-hidden="true" className="size-4" />
            Vendor
          </Link>
        ) : null}

        <Link
          aria-current={pathname === "/sensor" ? "page" : undefined}
          className={itemBase}
          href="/sensor"
          onClick={onNavigate}
        >
          <ChartLine aria-hidden="true" className="size-4" />
          Sensor
        </Link>

        <Link
          aria-current={pathname.startsWith("/flows") ? "page" : undefined}
          className={itemBase}
          href="/flows"
          onClick={onNavigate}
        >
          <Network aria-hidden="true" className="size-4" />
          NetFlow
        </Link>

        {canManageIncidents ? (
          <Link
            aria-current={pathname.startsWith("/topology") ? "page" : undefined}
            className={itemBase}
            href="/topology"
            onClick={onNavigate}
          >
            <Waypoints aria-hidden="true" className="size-4" />
            Topologi
          </Link>
        ) : null}

        <div className="my-4 border-t-2 border-border" />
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

      <div className="mt-auto border-t-2 border-border pt-4">
        {canSeeSettings ? (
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
          "hidden sticky top-[calc(72px+env(safe-area-inset-top))] h-[calc(100svh-72px-env(safe-area-inset-top))] w-64 shrink-0 overflow-y-auto border-r-2 border-sidebar-border bg-sidebar md:block",
          className
        )}
      >
        <SidebarNav />
      </aside>

      <button
        aria-controls="mobile-sidebar"
        aria-expanded={mobileOpen}
        aria-label="Buka navigasi"
        className="fixed top-1/2 left-0 z-40 flex -translate-y-1/2 flex-col items-center gap-1.5 border-2 border-l-0 border-border bg-primary py-3 pr-2 pl-1.5 font-mono text-[10px] font-bold tracking-wide text-primary-foreground uppercase shadow-brutal-sm transition-colors hover:bg-[color-mix(in_oklch,var(--primary),white_12%)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:hidden"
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
            className="animate-[sidebar-in_0.3s_cubic-bezier(0.16,1,0.3,1)_both] absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r-2 border-sidebar-border bg-sidebar pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-brutal-lg"
            id="mobile-sidebar"
          >
            <div className="flex items-center justify-between border-b-2 border-border px-6 py-4">
              <p className="font-heading text-base uppercase tracking-tight">
                Navigasi
              </p>
              <button
                aria-label="Tutup navigasi"
                className="flex size-9 items-center justify-center border-2 border-border bg-card text-foreground shadow-brutal-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-11"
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
