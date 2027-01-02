"use client"

import { LogOut, Moon, Sun } from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { useTheme } from "@/components/layout/theme-provider"
import { Button } from "@/components/ui/button"
import { companyLogoUrl, logout } from "@/lib/api"

const PAGE_TITLES: Record<string, string> = {
  dashboard: "Dashboard",
  devices: "Device",
  availability: "Ketersediaan",
  incidents: "Insiden",
  sla: "SLA",
  sensor: "Sensor",
  flows: "NetFlow",
  monitoring: "Monitoring",
  problems: "Log Masalah",
  credentials: "Kredensial",
  users: "Pengguna",
  corporates: "Korporat",
  vendors: "Vendor",
  settings: "Pengaturan",
}

export function Header() {
  const pathname = usePathname()
  const router = useRouter()
  const { resolvedTheme, setTheme } = useTheme()
  const page = pathname.split("/").filter(Boolean).pop() || "dashboard"
  const title =
    PAGE_TITLES[page] ?? page.charAt(0).toUpperCase() + page.slice(1)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setMounted(true), 0)
    return () => window.clearTimeout(timer)
  }, [])

  const isDark = mounted && resolvedTheme === "dark"

  // No logo uploaded -> the route 404s and onError falls back to the Z mark.
  const [logoFailed, setLogoFailed] = useState(false)

  return (
    <header className="sticky top-0 z-30 border-b-2 border-border bg-background pt-[env(safe-area-inset-top)]">
      <div className="relative flex h-[72px] items-center px-4 sm:px-8 md:px-0">
        <Link
          className="flex min-w-0 items-center gap-3 rounded-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:w-64 md:shrink-0 md:px-8"
          href="/dashboard"
        >
          {logoFailed ? (
            <span className="flex size-9 items-center justify-center border-2 border-border bg-primary font-heading text-sm text-primary-foreground shadow-brutal-sm">
              Z
            </span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt="Logo perusahaan"
              className="size-9 shrink-0 border-2 border-border bg-card object-contain p-0.5"
              src={companyLogoUrl()}
              onError={() => setLogoFailed(true)}
            />
          )}
          <span className="hidden min-w-0 flex-col leading-none sm:flex">
            <span className="font-heading text-base tracking-tight uppercase">
              Zentmonitor
            </span>
            <span className="mt-1 font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
              One System Monitoring
            </span>
          </span>
        </Link>

        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-4">
          <div className="flex min-w-0 items-center border-l-2 border-border pl-4 md:pl-6">
            <p className="truncate font-heading text-lg uppercase tracking-tight">
              {title}
            </p>
          </div>
          <Button
            className="ml-auto"
            aria-label={isDark ? "Ganti ke tema terang" : "Ganti ke tema gelap"}
            aria-pressed={isDark}
            size="icon"
            variant="ghost"
            onClick={() => setTheme(isDark ? "light" : "dark")}
          >
            {isDark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
          </Button>
          <Button
            aria-label="Keluar"
            className="hover:text-destructive"
            size="icon"
            variant="ghost"
            onClick={() => {
              void logout().finally(() => router.replace("/login"))
            }}
          >
            <LogOut aria-hidden="true" />
          </Button>
        </div>
      </div>
    </header>
  )
}
