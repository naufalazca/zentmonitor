"use client"

import { Save, ShieldCheck } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Alert } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { LoadingText, Spinner } from "@/components/ui/spinner"
import {
  fetchSLASettings,
  updateSLASettings,
  type SLASettings,
} from "@/lib/api"

type PolicyOption = {
  key: keyof SLASettings
  label: string
  description: string
}

const POLICY_OPTIONS: PolicyOption[] = [
  {
    key: "count_kita",
    label: "Kita (Internal)",
    description: "Gangguan pada infrastruktur, jaringan, atau operasional internal.",
  },
  {
    key: "count_vendor",
    label: "Vendor",
    description: "Gangguan pada link atau layanan pihak ketiga / vendor.",
  },
  {
    key: "count_pelanggan",
    label: "Pelanggan",
    description: "Gangguan akibat sisi pelanggan (listrik, perangkat lokal, dll.).",
  },
  {
    key: "count_unclassified",
    label: "Belum diklasifikasi",
    description: "Gangguan tanpa RFO atau dengan Segment of Fault belum diketahui.",
  },
]

function samePolicy(a: SLASettings | null, b: SLASettings | null): boolean {
  if (!a || !b) return true
  return (
    a.count_kita === b.count_kita &&
    a.count_vendor === b.count_vendor &&
    a.count_pelanggan === b.count_pelanggan &&
    a.count_unclassified === b.count_unclassified
  )
}

export function SlaCard({ editable }: { editable: boolean }) {
  const [saved, setSaved] = useState<SLASettings | null>(null)
  const [draft, setDraft] = useState<SLASettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    setError("")
    try {
      const cfg = await fetchSLASettings()
      setSaved(cfg)
      setDraft(cfg)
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

  const dirty = !samePolicy(saved, draft)

  const toggle = (key: keyof SLASettings) => {
    if (!editable || !draft) return
    setMessage("")
    setDraft({ ...draft, [key]: !draft[key] })
  }

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setError("")
    setMessage("")
    try {
      const next = await updateSLASettings(draft)
      setSaved(next)
      setDraft(next)
      setMessage("Aturan SLA tersimpan. Laporan ketersediaan akan mengikuti aturan ini.")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Gagal menyimpan aturan SLA")
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      aria-labelledby="sla-settings-title"
      className="border-2 border-border bg-card p-6 shadow-brutal"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <div>
            <h2
              className="font-heading text-lg tracking-tight uppercase"
              id="sla-settings-title"
            >
              Aturan perhitungan SLA
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Pilih kategori Segment of Fault (SoF) yang dihitung sebagai downtime SLA pada laporan ketersediaan. Kategori yang tidak dicentang tetap tercatat di jurnal, namun tidak mengurangi persentase uptime.
            </p>
          </div>
        </div>
        {!editable ? (
          <Badge variant="outline">Hanya superadmin</Badge>
        ) : null}
      </div>

      {loading && !draft ? (
        <div className="mt-5">
          <LoadingText label="Memuat aturan SLA…" />
        </div>
      ) : draft ? (
        <div className="mt-5 divide-y divide-border/40 border-2 border-border">
          {POLICY_OPTIONS.map((option) => {
            const checked = draft[option.key]
            const id = `sla-rule-${option.key}`
            return (
              <label
                className={`flex min-h-14 flex-wrap items-center justify-between gap-4 px-4 py-3 ${
                  editable ? "cursor-pointer hover:bg-muted/50" : "opacity-80"
                }`}
                htmlFor={id}
                key={option.key}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <input
                    checked={checked}
                    className="mt-0.5 size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed"
                    disabled={!editable || saving}
                    id={id}
                    type="checkbox"
                    onChange={() => toggle(option.key)}
                  />
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold">
                      {option.label}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  </div>
                </div>
                <Badge
                  className={checked ? "border-foreground" : ""}
                  variant={checked ? "outline" : "muted"}
                >
                  {checked ? "Dihitung SLA" : "Dikecualikan"}
                </Badge>
              </label>
            )
          })}
        </div>
      ) : null}

      {message ? (
        <p className="mt-4 text-sm text-green-600 dark:text-green-400">
          {message}
        </p>
      ) : null}
      {error ? (
        <div className="mt-4">
          <Alert variant="destructive">{error}</Alert>
        </div>
      ) : null}

      {editable && draft ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <p className="text-xs text-muted-foreground">
            Perubahan berlaku langsung untuk seluruh laporan ketersediaan.
          </p>
          <Button
            className="min-h-11"
            disabled={!dirty || saving}
            onClick={() => void save()}
          >
            {saving ? <Spinner className="size-4" /> : <Save className="size-4" />}
            {saving ? "Menyimpan…" : "Simpan aturan"}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
