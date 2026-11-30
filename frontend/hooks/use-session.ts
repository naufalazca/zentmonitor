"use client"

import { useEffect, useState } from "react"

import { getSession, type Session } from "@/lib/api"

// Reads the cached login synchronously-safe: sessionStorage does not exist during
// the static export's prerender, so the first paint renders the no-session state
// and the effect fills it in. Same deferred pattern as the header's mount flag.
export function useSession(): Session | null {
  const [session, setSession] = useState<Session | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setSession(getSession()), 0)
    return () => window.clearTimeout(timer)
  }, [])

  return session
}
