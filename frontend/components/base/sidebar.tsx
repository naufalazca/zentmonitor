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
  Users,
  X,
} from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"

import { useSession } from "@/hooks/use-session"
import { ROLE_LABELS } from "@/lib/api"
import { cn } from "@/lib/utils"

type SidebarProps = {
  className?: string
}

const submenus = [
  { label: "Daftar device", href: "/devices" },
  { label: "Grafik", href: "/graph" },
  { label: "Ketersediaan", href: "#availability" },
  { label: "Insiden", href: "#incidents" },
]

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname()
  const deviceActive = submenus.some(
    (item) => item.href.startsWith("/") && pathname === item.href
  )
  const [open, setOpen] = useState(true)
  const session = useSession()
  const roleLabel = session ? ROLE_LABELS[session.role] : null
  const canSeeCredentials = session?.role !== "client"
  const canManageUsers = session?.role === "superadmin"

  return (
    <nav aria-label="Navigasi utama" className="flex h-full flex-col p-4">
      <div className="mb-6 px-3">
        <p className="text-[11px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
          Ruang kerja
        </p>
        <p className="mt-1 text-sm font-medium">Operasional</p>
        {roleLabel ? (
          <p className="mt-1 text-[11px] text-muted-foreground">
            Masuk sebagai {roleLabel}
          </p>
        ) : null}
      </div>

      <div className="space-y-1">
        <Link
          aria-current={pathname === "/dashboard" ? "page" : undefined}
          className={cn(
            "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            pathname === "/dashboard"
              ? "bg-primary/10 font-semibold text-primary hover:bg-primary/15"
              : "font-medium text-foreground"
          )}
          href="/dashboard"
          onClick={onNavigate}
        >
          <Gauge aria-hidden="true" className="size-4" />
          Dashboard
        </Link>

        <button
          aria-expanded={open}
          className={cn(
            "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            deviceActive
              ? "bg-primary/10 font-semibold text-primary hover:bg-primary/15"
              : "font-medium text-foreground hover:bg-muted"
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

        {open && (
          <div className="ml-5 space-y-1 border-l pl-3">
            {submenus.map((item) =>
              item.href.startsWith("/") ? (
                <Link
                  aria-current={pathname === item.href ? "page" : undefined}
                  className={cn(
                    "flex min-h-10 items-center rounded-md px-3 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    pathname === item.href
                      ? "bg-muted font-semibold text-foreground"
                      : "font-medium text-foreground"
                  )}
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
                  <span className="text-[10px] tracking-wide uppercase">
                    Segera
                  </span>
                </span>
              )
            )}
          </div>
        )}

        {canSeeCredentials ? (
          <Link
            aria-current={pathname === "/credentials" ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              pathname === "/credentials"
                ? "bg-primary/10 font-semibold text-primary hover:bg-primary/15"
                : "font-medium text-foreground"
            )}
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
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              pathname === "/users"
                ? "bg-primary/10 font-semibold text-primary hover:bg-primary/15"
                : "font-medium text-foreground"
            )}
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
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              pathname === "/corporates"
                ? "bg-primary/10 font-semibold text-primary hover:bg-primary/15"
                : "font-medium text-foreground"
            )}
            href="/corporates"
            onClick={onNavigate}
          >
            <Building2 aria-hidden="true" className="size-4" />
            Korporat
          </Link>
        ) : null}

        <div className="my-4 border-t" />
        <p className="px-3 pb-2 text-[11px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
          Pemantauan
        </p>
        <Link
          aria-current={pathname === "/monitoring" ? "page" : undefined}
          className={cn(
            "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            pathname === "/monitoring"
              ? "bg-primary/10 font-semibold text-primary hover:bg-primary/15"
              : "font-medium text-foreground"
          )}
          href="/monitoring"
          onClick={onNavigate}
        >
          <Gauge aria-hidden="true" className="size-4" />
          Monitoring
        </Link>
        <span className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground">
          <Bell aria-hidden="true" className="size-4" />
          Peringatan
          <span className="ml-auto text-[10px] tracking-wide uppercase">
            Segera
          </span>
        </span>
        <span className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground">
          <Network aria-hidden="true" className="size-4" />
          Integrasi
          <span className="ml-auto text-[10px] tracking-wide uppercase">
            Segera
          </span>
        </span>
      </div>

      <div className="mt-auto border-t pt-4">
        <span className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground">
          <SlidersHorizontal aria-hidden="true" className="size-4" />
          Pengaturan
          <span className="ml-auto text-[10px] tracking-wide uppercase">
            Segera
          </span>
        </span>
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
          "hidden min-h-[calc(100svh-4rem)] w-64 shrink-0 border-r bg-background md:block",
          className
        )}
      >
        <SidebarNav />
      </aside>

      <button
        aria-controls="mobile-sidebar"
        aria-expanded={mobileOpen}
        aria-label="Buka navigasi"
        className="fixed top-1/2 left-0 z-40 flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-r-lg border border-l-0 bg-background py-3 pr-2 pl-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase shadow-sm transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:hidden"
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
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            aria-label="Navigasi utama"
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r bg-background shadow-xl"
            id="mobile-sidebar"
          >
            <div className="flex items-center justify-between border-b px-4 py-3">
              <p className="text-sm font-semibold">Navigasi</p>
              <button
                aria-label="Tutup navigasi"
                className="flex size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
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
