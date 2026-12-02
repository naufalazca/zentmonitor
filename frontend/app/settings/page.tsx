"use client"

import { RefreshCw, Upload } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { AuthGuard } from "@/components/base/auth-guard"
import { PageHeader, PageLayout } from "@/components/base/page-layout"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { useSession } from "@/hooks/use-session"
import {
  fetchCompanyLogoObjectUrl,
  fetchCompanySettings,
  uploadCompanyLogo,
  type CompanySettings,
} from "@/lib/api"

function SettingsContent() {
  const [company, setCompany] = useState<CompanySettings | null>(null)
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const session = useSession()
  const isSuperadmin = session?.role === "superadmin"
  const fileInput = useRef<HTMLInputElement>(null)

  const loadLogo = useCallback(async () => {
    const url = await fetchCompanyLogoObjectUrl()
    setLogoUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return url
    })
  }, [])

  const load = useCallback(async () => {
    setError("")
    try {
      setCompany(await fetchCompanySettings())
      await loadLogo()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
    }
  }, [loadLogo])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  // Revoke the object URL when the page unmounts so the blob is not leaked.
  useEffect(() => {
    return () => {
      if (logoUrl) URL.revokeObjectURL(logoUrl)
    }
  }, [logoUrl])

  const upload = async (file: File) => {
    setSaving(true)
    setError("")
    try {
      const updated = await uploadCompanyLogo(file)
      setCompany(updated)
      await loadLogo()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Upload gagal")
    } finally {
      setSaving(false)
      if (fileInput.current) fileInput.current.value = ""
    }
  }

  return (
    <PageLayout>
      <PageHeader
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className="size-4" />
            Muat ulang
          </Button>
        }
        description="Identitas penerbit yang tampil di kop laporan RFO."
        title="Pengaturan"
      />

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      <div className="rounded-xl border border-border bg-card p-6">
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex size-24 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/30">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt="Logo perusahaan"
                className="max-h-full max-w-full object-contain"
                src={logoUrl}
              />
            ) : (
              <span className="px-2 text-center text-[11px] text-muted-foreground">
                Belum ada logo
              </span>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Nama perusahaan</p>
            <p className="text-lg font-semibold">
              {company?.name ?? (loading ? "Memuat…" : "-")}
            </p>
          </div>
        </div>

        {isSuperadmin ? (
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border pt-6">
            <input
              accept="image/png,image/jpeg"
              className="hidden"
              ref={fileInput}
              type="file"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void upload(file)
              }}
            />
            <Button
              disabled={saving}
              onClick={() => fileInput.current?.click()}
            >
              <Upload className="size-4" />
              {saving ? "Mengunggah…" : "Unggah logo"}
            </Button>
            <p className="text-xs text-muted-foreground">
              PNG atau JPEG, maksimal 5 MB.
            </p>
          </div>
        ) : null}
      </div>
    </PageLayout>
  )
}

export default function SettingsPage() {
  return (
    <AuthGuard>
      <SettingsContent />
    </AuthGuard>
  )
}
