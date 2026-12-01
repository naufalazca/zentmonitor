"use client"

import { LogOut, Moon, Sun } from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { logout } from "@/lib/api"

const PAGE_TITLES: Record<string, string> = {
  dashboard: "Dashboard",
  devices: "Device",
  graph: "Grafik",
  monitoring: "Monitoring",
  credentials: "Kredensial",
  users: "Pengguna",
  corporates: "Korporat",
}

export function Header() {
  const pathname = usePathname()
  const router = useRouter()
  const { resolvedTheme, setTheme } = useTheme()
  const page = pathname.split("/").filter(Boolean).pop() || "dashboard"
  const title = PAGE_TITLES[page] ?? page.charAt(0).toUpperCase() + page.slice(1)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setMounted(true), 0)
    return () => window.clearTimeout(timer)
  }, [])

  const isDark = mounted && resolvedTheme === "dark"

  return (
    <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="relative flex h-16 items-center px-4 sm:px-8 md:px-0">
        <Link
          className="flex items-center gap-3 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:w-64 md:shrink-0 md:px-8"
          href="/dashboard"
        >
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">
            Z
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-sm font-semibold tracking-tight">
              Zentmonitor
            </span>
            <span className="mt-1 text-[11px] text-muted-foreground">
              Ketersediaan perangkat
            </span>
          </span>
        </Link>

        <div className="flex min-w-0 flex-1 items-center gap-4">
          <div className="flex items-center border-l pl-4 md:pl-6">
            <p className="text-lg font-semibold">{title}</p>
          </div>
          <Button
            className="ml-auto"
            aria-label={
              isDark ? "Ganti ke tema terang" : "Ganti ke tema gelap"
            }
            aria-pressed={isDark}
            size="icon"
            variant="ghost"
            onClick={() => setTheme(isDark ? "light" : "dark")}
          >
            {isDark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
          </Button>
          <Button
            aria-label="Keluar"
            size="icon"
            variant="ghost"
            onClick={() => {
              logout()
              router.replace("/login")
            }}
          >
            <LogOut aria-hidden="true" />
          </Button>
        </div>
      </div>
    </header>
  )
}
