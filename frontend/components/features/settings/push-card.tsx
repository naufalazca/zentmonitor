"use client"

import { Bell, BellOff, Send } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  currentPushSubscription,
  disablePush,
  enablePush,
  fetchPushConfig,
  pushSupported,
  sendTestPush,
} from "@/lib/api"

// PushCard lets a manager/superadmin opt this browser into device-down push
// notifications. Permission prompt must come from a click, so nothing here
// auto-subscribes on mount.
export function PushCard() {
  const [supported, setSupported] = useState(false)
  const [configured, setConfigured] = useState(false)
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  const refresh = useCallback(async () => {
    const ok = pushSupported()
    setSupported(ok)
    if (!ok) return
    try {
      const config = await fetchPushConfig()
      setConfigured(config.enabled)
      setSubscribed(!!(await currentPushSubscription()))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  const toggle = async () => {
    setBusy(true)
    setError("")
    setMessage("")
    try {
      if (subscribed) {
        await disablePush()
        setSubscribed(false)
      } else {
        await enablePush()
        setSubscribed(true)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Gagal mengubah notifikasi")
    } finally {
      setBusy(false)
    }
  }

  const test = async () => {
    setTesting(true)
    setError("")
    setMessage("")
    try {
      await sendTestPush()
      setMessage("Notifikasi tes terkirim.")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Gagal mengirim tes")
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="border-2 border-border bg-card shadow-brutal p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-semibold">Notifikasi perangkat down</p>
          <p className="text-xs text-muted-foreground">
            {!supported
              ? "Browser ini tidak mendukung notifikasi push."
              : !configured
                ? "Push belum dikonfigurasi di server (VAPID)."
                : subscribed
                  ? "Aktif di browser ini. Kamu akan menerima notifikasi saat perangkat down."
                  : "Nonaktif. Aktifkan untuk menerima notifikasi saat perangkat down."}
          </p>
        </div>
        {supported && configured ? (
          <div className="flex flex-wrap items-center gap-2">
            {subscribed ? (
              <Button disabled={testing} variant="outline" onClick={() => void test()}>
                <Send className="size-4" />
                {testing ? "Mengirim…" : "Kirim tes"}
              </Button>
            ) : null}
            <Button disabled={busy} variant={subscribed ? "outline" : "default"} onClick={() => void toggle()}>
              {subscribed ? <BellOff className="size-4" /> : <Bell className="size-4" />}
              {busy ? "Memproses…" : subscribed ? "Matikan notifikasi" : "Aktifkan notifikasi"}
            </Button>
          </div>
        ) : null}
      </div>
      {message ? <p className="mt-3 text-sm text-green-600 dark:text-green-400">{message}</p> : null}
      {error ? (
        <div className="mt-4">
          <Alert variant="destructive">{error}</Alert>
        </div>
      ) : null}
    </div>
  )
}
