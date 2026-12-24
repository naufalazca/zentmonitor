"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"

type PushPayload = {
  title?: string
  body?: string
  url?: string
  tag?: string
}

// In-app banner + beep for Web Push messages while the tab is open. The OS
// notification sound is browser/OS controlled; this guarantees a visible alert
// and an audible beep when the app is on screen. Audio needs a prior user
// gesture (autoplay policy), so the AudioContext unlocks on first click/key.
export function PushAlert() {
  const [alert, setAlert] = useState<PushPayload | null>(null)
  const audioRef = useRef<AudioContext | null>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    const unlock = () => {
      if (!audioRef.current) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext
        if (Ctor) audioRef.current = new Ctor()
      }
      void audioRef.current?.resume()
    }
    window.addEventListener("pointerdown", unlock, { passive: true })
    window.addEventListener("keydown", unlock)

    const beep = () => {
      const ctx = audioRef.current
      if (!ctx) return
      void ctx.resume().then(() => {
        const now = ctx.currentTime
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = "sawtooth"
        // 3 sweeps of a two-tone siren (~2.4s), then silence.
        for (let i = 0; i < 3; i++) {
          const start = now + i * 0.8
          osc.frequency.setValueAtTime(650, start)
          osc.frequency.linearRampToValueAtTime(1200, start + 0.38)
          osc.frequency.linearRampToValueAtTime(650, start + 0.76)
        }
        gain.gain.setValueAtTime(0.0001, now)
        gain.gain.exponentialRampToValueAtTime(0.18, now + 0.05)
        gain.gain.setValueAtTime(0.18, now + 2.3)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4)
        osc.connect(gain).connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 2.4)
      })
    }

    const onMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; payload?: PushPayload } | null
      if (!msg || msg.type !== "zentmonitor:push") return
      const payload = msg.payload ?? {}
      setAlert(payload)
      beep()
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        setAlert((current) => (current === payload ? null : current))
      }, 15000)
    }

    if (!("serviceWorker" in navigator)) return
    navigator.serviceWorker.addEventListener("message", onMessage)
    return () => {
      navigator.serviceWorker.removeEventListener("message", onMessage)
      window.removeEventListener("pointerdown", unlock)
      window.removeEventListener("keydown", unlock)
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  if (!alert) return null
  return (
    <div
      className="fixed top-4 right-4 z-50 w-[min(360px,calc(100vw-2rem))] border-2 border-border bg-card p-4 shadow-brutal"
      role="alert"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{alert.title || "Zentmonitor"}</p>
          {alert.body ? (
            <p className="mt-1 text-sm text-muted-foreground">{alert.body}</p>
          ) : null}
          {alert.url ? (
            <Link
              className="mt-2 inline-block text-sm font-medium underline"
              href={alert.url}
              onClick={() => setAlert(null)}
            >
              Lihat detail
            </Link>
          ) : null}
        </div>
        <button
          aria-label="Tutup notifikasi"
          className="shrink-0 border-2 border-border px-2 text-sm leading-6"
          onClick={() => setAlert(null)}
        >
          ×
        </button>
      </div>
    </div>
  )
}
