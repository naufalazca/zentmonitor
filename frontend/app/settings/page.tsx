"use client"

import { RefreshCw, Upload } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { AuthGuard } from "@/components/layout/auth-guard"
import { PageHeader, PageLayout } from "@/components/layout/page-layout"
import { PushCard } from "@/components/features/settings/push-card"
import { SlaCard } from "@/components/features/settings/sla-card"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { LoadingText } from "@/components/ui/spinner"
import { useSession } from "@/hooks/use-session"
import {
  companyLogoUrl,
  fetchCompanySettings,
  uploadCompanyLogo,
  type CompanySettings,
} from "@/lib/api"

function SettingsContent() {
  const [company, setCompany] = useState<CompanySettings | null>(null)
  const [logoVersion, setLogoVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const session = useSession()
  const isSuperadmin = session?.role === "superadmin"
  const canReceivePush =
    session?.role === "superadmin" || session?.role === "manager"
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setError("")
    try {
      setCompany(await fetchCompanySettings())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const upload = async (file: File) => {
    setSaving(true)
    setError("")
    try {
      setCompany(await uploadCompanyLogo(file))
      setLogoVersion((previous) => previous + 1)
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
        description="Identitas penerbit laporan RFO, aturan perhitungan SLA, dan notifikasi."
        title="Pengaturan"
      />

      {error ? <Alert variant="destructive">{error}</Alert> : null}

      <div className="border-2 border-border bg-card shadow-brutal p-6">
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex size-24 items-center justify-center overflow-hidden rounded-none border-2 border-border bg-muted">
            {company?.has_logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt="Logo perusahaan"
                className="max-h-full max-w-full object-contain"
                src={`${companyLogoUrl()}?v=${logoVersion}`}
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
              {company?.name ?? (loading ? <LoadingText label="Memuat…" /> : "-")}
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

      <div className="mt-6">
        <SlaCard editable={isSuperadmin} />
      </div>

      {canReceivePush ? (
        <div className="mt-6">
          <PushCard />
        </div>
      ) : null}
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
