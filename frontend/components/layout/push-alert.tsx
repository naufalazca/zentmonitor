"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"

import { useSession } from "@/hooks/use-session"
import { autoSubscribePush } from "@/lib/api"
import {
  applyAck,
  applyPush,
  emptyPushAlerts,
  type PushAlertState,
  type PushPayload,
} from "@/lib/push-alerts"

// In-app alert list + one-shot chime for Web Push messages while tab is open.
// The OS notification sound is browser/OS controlled; this guarantees a visible
// alert list and a single audible chime per incoming push. Audio needs a prior
// user gesture (autoplay policy), so the AudioContext unlocks on first click/key.
export function PushAlert() {
  const session = useSession()
  const canReceivePush =
    session?.role === "superadmin" || session?.role === "manager"
  const [state, setState] = useState<PushAlertState>(emptyPushAlerts)
  const stateRef = useRef(state)
  const audioRef = useRef<AudioContext | null>(null)
  const genRef = useRef(0)
  const oscsRef = useRef<Set<OscillatorNode>>(new Set())

  const stopSound = useCallback(() => {
    genRef.current++
    for (const osc of oscsRef.current) {
      try {
        osc.stop()
      } catch {
        // already stopped
      }
    }
    oscsRef.current.clear()
  }, [])

  const acknowledge = useCallback(
    (key: string, broadcastTag?: string) => {
      const next = applyAck(stateRef.current, [key])
      if (next === stateRef.current) return
      stateRef.current = next
      setState(next)
      if (!next.alerts.length) stopSound()
      if (broadcastTag) {
        navigator.serviceWorker?.controller?.postMessage({
          type: "zentmonitor:ack",
          tags: [broadcastTag],
        })
      }
    },
    [stopSound]
  )

  useEffect(() => {
    if (!canReceivePush) {
      // Logout / role change: drop alerts and audio so the next account on
      // this browser does not inherit them. Deferred like useSession so state
      // is not set synchronously inside the effect body.
      const timer = window.setTimeout(() => {
        stateRef.current = emptyPushAlerts
        setState(emptyPushAlerts)
      }, 0)
      stopSound()
      void audioRef.current?.close().catch(() => {})
      audioRef.current = null
      return () => window.clearTimeout(timer)
    }
    if (!("serviceWorker" in navigator)) return
    let cancelled = false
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
    // Subscribe automatically: silently when permission is already granted,
    // once from the first user gesture when the browser still has to ask.
    // The gesture listener is attached up front so a click during the initial
    // async check still counts as user activation.
    let prompted = false
    let subscribed = false
    const autoPrompt = () => {
      if (prompted || subscribed) return
      prompted = true
      void autoSubscribePush(true)
        .then((status) => {
          if (status === "default") prompted = false
          else subscribed = true
        })
        .catch(() => {
          prompted = false
        })
    }
    window.addEventListener("pointerdown", autoPrompt, { passive: true })
    window.addEventListener("keydown", autoPrompt)
    void autoSubscribePush()
      .then((status) => {
        if (cancelled) return
        subscribed = status !== "default"
      })
      .catch(() => {})
    window.addEventListener("pointerdown", unlock, { passive: true })
    window.addEventListener("keydown", unlock)

    // One-shot alarm: 3 quick high sawtooth blips, peak gain near full scale so
    // it cuts through background noise.
    const chime = () => {
      const ctx = audioRef.current
      if (!ctx) return
      const gen = genRef.current
      void ctx.resume().then(() => {
        if (gen !== genRef.current) return
        const now = ctx.currentTime
        for (const [i, freq] of [880, 1100, 880].entries()) {
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          const start = now + i * 0.16
          osc.type = "sawtooth"
          osc.frequency.setValueAtTime(freq, start)
          gain.gain.setValueAtTime(0.0001, start)
          gain.gain.exponentialRampToValueAtTime(0.9, start + 0.01)
          gain.gain.setValueAtTime(0.9, start + 0.12)
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.15)
          osc.connect(gain).connect(ctx.destination)
          osc.onended = () => oscsRef.current.delete(osc)
          oscsRef.current.add(osc)
          osc.start(start)
          osc.stop(start + 0.16)
        }
      })
    }

    const onMessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type?: string; payload?: PushPayload; tags?: string[] }
        | null
      if (!msg) return
      if (msg.type === "zentmonitor:ack") {
        // Acknowledged elsewhere: drop without re-broadcasting.
        const next = applyAck(stateRef.current, msg.tags ?? [])
        if (next === stateRef.current) return
        stateRef.current = next
        setState(next)
        if (!next.alerts.length) stopSound()
        return
      }
      if (msg.type !== "zentmonitor:push") return
      const next = applyPush(stateRef.current, msg.payload ?? {})
      if (next === stateRef.current) return
      stateRef.current = next
      setState(next)
      chime()
    }

    navigator.serviceWorker.addEventListener("message", onMessage)
    return () => {
      cancelled = true
      navigator.serviceWorker.removeEventListener("message", onMessage)
      window.removeEventListener("pointerdown", unlock)
      window.removeEventListener("keydown", unlock)
      window.removeEventListener("pointerdown", autoPrompt)
      window.removeEventListener("keydown", autoPrompt)
      stopSound()
      void audioRef.current?.close().catch(() => {})
      audioRef.current = null
    }
  }, [canReceivePush, stopSound])

  if (!canReceivePush || !state.alerts.length) return null
  return (
    <div className="fixed top-4 right-4 z-50 flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2">
      {state.alerts.map((alert) => (
        <div
          key={alert.key}
          role="alert"
          className="border-2 border-border bg-card p-4 shadow-brutal"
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
                  onClick={() => acknowledge(alert.key, alert.tag)}
                >
                  Lihat detail
                </Link>
              ) : null}
            </div>
            <button
              aria-label="Tutup notifikasi"
              className="shrink-0 border-2 border-border px-2 text-sm leading-6"
              onClick={() => acknowledge(alert.key, alert.tag)}
            >
              ×
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
