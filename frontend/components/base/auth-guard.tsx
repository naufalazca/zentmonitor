"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { isLoggedIn, UNAUTHORIZED_EVENT } from "@/lib/api"

// Client-side gate only: the static export cannot run middleware, so this just
// keeps the UI honest. The Go API enforces auth (and role) on every /api request,
// so hiding controls here is convenience, not the security boundary.
export function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const check = () => {
      const authed = isLoggedIn()
      setReady(authed)
      if (!authed) router.replace("/login")
    }
    check()
    window.addEventListener(UNAUTHORIZED_EVENT, check)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, check)
  }, [router])

  if (!ready) {
    return (
      <div className="flex min-h-svh items-center justify-center font-mono text-sm text-muted-foreground">
        Memeriksa sesi…
      </div>
    )
  }
  return <>{children}</>
}
