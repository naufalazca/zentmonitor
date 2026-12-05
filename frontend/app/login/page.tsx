"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ApiError, companyLogoUrl, isLoggedIn, login } from "@/lib/api"

// BrandMark shows the uploaded company logo, falling back to the Z tile when
// none exists (the logo route 404s, which fires onError).
function BrandMark() {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span className="flex size-9 items-center justify-center rounded-lg bg-primary font-mono text-sm font-bold text-primary-foreground glow-primary">
        Z
      </span>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt="Logo perusahaan"
      className="size-9 shrink-0 rounded-lg object-contain"
      src={companyLogoUrl()}
      onError={() => setFailed(true)}
    />
  )
}

export default function LoginPage() {
  const router = useRouter()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  // Already signed in? Skip the form. (Session lives in sessionStorage.)
  useEffect(() => {
    if (isLoggedIn()) router.replace("/dashboard")
  }, [router])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await login(username, password)
      router.replace("/dashboard")
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(
          caught.status === 401
            ? "Nama pengguna atau kata sandi salah."
            : caught.message
        )
      } else {
        // fetch() rejects with TypeError on network failure; the browser's
        // message is English and technical, so speak the user's language.
        setError("Tidak dapat terhubung ke server. Periksa koneksi Anda.")
      }
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-svh items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm rounded-xl glass p-8 glow-primary">
        <div className="mb-8 flex items-center gap-4">
          <BrandMark />
          <div className="leading-none">
            <p className="font-mono text-sm font-semibold tracking-tight">
              Zentmonitor
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              One System Monitoring
            </p>
          </div>
        </div>

        <h1 className="font-mono text-xl font-semibold tracking-tight">
          Masuk
        </h1>

        <form className="mt-8 space-y-5" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor="username">Nama pengguna</Label>
            <Input
              autoComplete="username"
              autoFocus
              id="username"
              onChange={(event) => setUsername(event.target.value)}
              required
              value={username}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Kata sandi</Label>
            <Input
              autoComplete="current-password"
              id="password"
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </div>
          {error ? (
            <p
              aria-live="assertive"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          ) : null}
          <Button className="w-full" disabled={busy} type="submit">
            {busy ? "Memeriksa…" : "Masuk"}
          </Button>
        </form>
      </div>
    </div>
  )
}
