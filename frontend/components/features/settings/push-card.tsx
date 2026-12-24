"use client"

import { Bell, Send } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { autoSubscribePush, sendTestPush, type PushPermission } from "@/lib/api"

// PushCard shows automatic push-notification status. Subscribing happens on
// its own (see PushAlert); the button only exists for the browser permission
// prompt, which must come from a click.
export function PushCard() {
  const [status, setStatus] = useState<PushPermission | "loading" | "error">("loading")
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  const refresh = useCallback(async (prompt = false) => {
    setBusy(true)
    setError("")
    try {
      setStatus(await autoSubscribePush(prompt))
    } catch (caught) {
      setStatus("error")
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0)
    // Browser permission can change in site settings while the page is open;
    // re-read it whenever the tab comes back to the foreground.
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", onVisible)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onVisible)
    }
  }, [refresh])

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
            {status === "loading"
              ? "Memeriksa izin notifikasi…"
              : status === "unsupported"
                ? "Browser ini tidak mendukung notifikasi push."
                : status === "unconfigured"
                  ? "Push belum dikonfigurasi di server (VAPID)."
                  : status === "granted"
                    ? "Aktif otomatis di browser ini. Kamu akan menerima notifikasi saat perangkat down."
                    : status === "denied"
                      ? "Izin notifikasi diblokir browser. Izinkan notifikasi untuk situs ini di pengaturan browser."
                      : status === "error"
                        ? "Gagal memeriksa status notifikasi. Coba lagi."
                        : "Menunggu izin browser. Klik di mana saja untuk menampilkan permintaan izin."}
          </p>
        </div>
        {status === "granted" ? (
          <Button disabled={testing} variant="outline" onClick={() => void test()}>
            <Send className="size-4" />
            {testing ? "Mengirim…" : "Kirim tes"}
          </Button>
        ) : status === "default" ? (
          <Button disabled={busy} onClick={() => void refresh(true)}>
            <Bell className="size-4" />
            Izinkan notifikasi
          </Button>
        ) : status === "error" ? (
          <Button disabled={busy} onClick={() => void refresh()}>
            <Bell className="size-4" />
            Coba lagi
          </Button>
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
