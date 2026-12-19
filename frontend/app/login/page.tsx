"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ApiError, companyLogoUrl, isLoggedIn, login } from "@/lib/api"

// BrandMark shows the uploaded company logo, falling back to the Z tile when
// none exists (the logo route 404s, which fires onError).
function BrandMark() {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span className="flex size-10 items-center justify-center border-2 border-border bg-primary font-heading text-base text-primary-foreground shadow-brutal-sm">
        Z
      </span>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt="Logo perusahaan"
      className="size-10 shrink-0 border-2 border-border bg-card object-contain p-0.5 shadow-brutal-sm"
      src={companyLogoUrl()}
      onError={() => setFailed(true)}
    />
  )
}

export default function LoginPage() {
  const router = useRouter()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [remember, setRemember] = useState(false)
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
      await login(username, password, remember)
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
      <div className="w-full max-w-sm border-2 border-border bg-card p-8 shadow-brutal-lg">
        <div className="mb-8 flex items-center gap-4">
          <BrandMark />
          <div className="leading-none">
            <p className="font-heading text-base uppercase tracking-tight">
              Zentmonitor
            </p>
            <p className="mt-1.5 font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
              One System Monitoring
            </p>
          </div>
        </div>

        <h1 className="border-b-4 border-primary pb-3 font-heading text-3xl uppercase tracking-tight">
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
          <div className="flex items-center gap-2">
            <Checkbox
              id="remember"
              checked={remember}
              onCheckedChange={(checked) => setRemember(checked === true)}
            />
            <Label htmlFor="remember">Ingat saya</Label>
          </div>
          {error ? (
            <p
              aria-live="assertive"
              className="border-2 border-destructive bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive"
            >
              {error}
            </p>
          ) : null}
          <Button className="min-h-11 w-full" disabled={busy} type="submit">
            {busy ? "Memeriksa…" : "Masuk"}
          </Button>
        </form>
      </div>
    </div>
  )
}
