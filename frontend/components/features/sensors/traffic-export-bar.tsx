"use client"

import { useState } from "react"
import { CalendarClock, Check, FileDown, X } from "lucide-react"

import { downloadTrafficPdf } from "@/lib/api"
import { nowLocalInput, toLocalInput } from "@/lib/datetime"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"

import { RANGE_OPTIONS } from "./metric-range-controls"

const DEFAULT_EXPORT_MS = 24 * 60 * 60 * 1000

export function TrafficExportBar({
  targetId,
  deviceName,
  interfaces,
  onClose,
}: {
  targetId: string
  deviceName?: string
  interfaces: [string, string][]
  onClose: () => void
}) {
  const [exportInterfaces, setExportInterfaces] = useState<string[]>([])
  const [rangeMs, setRangeMs] = useState<number>(DEFAULT_EXPORT_MS)
  const [customRange, setCustomRange] = useState(false)
  const [exportFrom, setExportFrom] = useState(() =>
    toLocalInput(new Date(Date.now() - DEFAULT_EXPORT_MS).toISOString())
  )
  const [exportTo, setExportTo] = useState(() => nowLocalInput())
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const handleExport = async () => {
    setExporting(true)
    setError(null)
    setDone(false)
    const now = new Date()
    const fromISO = customRange
      ? new Date(exportFrom).toISOString()
      : new Date(now.getTime() - rangeMs).toISOString()
    const toISO = customRange
      ? new Date(exportTo).toISOString()
      : now.toISOString()
    if (Date.parse(fromISO) >= Date.parse(toISO)) {
      setError("Waktu mulai harus lebih awal dari waktu selesai.")
      setExporting(false)
      return
    }
    try {
      await downloadTrafficPdf({
        targetId,
        from: fromISO,
        to: toISO,
        interfaces: exportInterfaces,
      })
      setDone(true)
    } catch (reason) {
      setError(
        reason instanceof TypeError
          ? "Tidak dapat terhubung ke server. Periksa koneksi Anda."
          : reason instanceof Error
            ? reason.message
            : "Tidak dapat membuat laporan PDF."
      )
    } finally {
      setExporting(false)
    }
  }

  return (
    <section
      aria-label="Export laporan trafik PDF"
      className="border-2 border-border bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border/40 pb-3">
        <div className="min-w-0">
          <h2 className="font-heading text-sm uppercase tracking-wide">
            Export PDF Trafik
          </h2>
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">
            {deviceName ?? "Device"} · {exportInterfaces.length}/
            {interfaces.length} interface dipilih
          </p>
        </div>
        <button
          aria-label="Tutup panel export PDF"
          className="inline-flex size-9 cursor-pointer items-center justify-center border border-border bg-background text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 font-mono text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
          Rentang
          <select
            className="h-10 cursor-pointer border-2 border-border bg-background px-2.5 font-mono text-xs font-semibold text-foreground normal-case tracking-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            disabled={customRange || exporting}
            onChange={(event) => {
              setRangeMs(Number(event.target.value))
              setDone(false)
            }}
            value={rangeMs}
          >
            {RANGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-h-10 cursor-pointer items-center gap-2 text-xs font-semibold text-muted-foreground">
          <Checkbox
            checked={customRange}
            onCheckedChange={(next) => {
              const on = next === true
              setCustomRange(on)
              setDone(false)
              setError(null)
              if (on) {
                setExportFrom(
                  toLocalInput(new Date(Date.now() - rangeMs).toISOString())
                )
                setExportTo(nowLocalInput())
              }
            }}
          />
          <CalendarClock aria-hidden="true" className="size-3.5" />
          Rentang kustom
        </label>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {done && (
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-success">
              <Check aria-hidden="true" className="size-3.5" />
              PDF berhasil diunduh
            </span>
          )}
          <Button
            className="min-h-10"
            disabled={
              exporting || !targetId || exportInterfaces.length === 0
            }
            onClick={() => void handleExport()}
          >
            <FileDown aria-hidden="true" className="size-4" />
            {exporting ? "Membuat PDF…" : "Unduh PDF"}
          </Button>
        </div>
      </div>

      {customRange && (
        <div className="mt-3 flex flex-wrap items-end gap-3 border border-border/60 bg-muted/40 p-3">
          <label className="block font-mono text-[11px] font-semibold text-muted-foreground">
            Mulai
            <Input
              className="mt-1 h-10 bg-background"
              onChange={(event) => {
                setExportFrom(event.target.value)
                setDone(false)
              }}
              type="datetime-local"
              value={exportFrom}
            />
          </label>
          <label className="block font-mono text-[11px] font-semibold text-muted-foreground">
            Selesai
            <Input
              className="mt-1 h-10 bg-background"
              min={exportFrom}
              onChange={(event) => {
                setExportTo(event.target.value)
                setDone(false)
              }}
              type="datetime-local"
              value={exportTo}
            />
          </label>
        </div>
      )}

      <fieldset className="mt-3 border-t border-border/40 pt-3">
        <legend className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
          Interface yang diekspor
        </legend>
        {interfaces.length === 0 ? (
          <p className="mt-2 font-mono text-xs text-warning">
            Device ini tidak memiliki interface untuk diekspor.
          </p>
        ) : (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {interfaces.map(([id, label]) => (
                <label
                  key={id}
                  className="flex min-h-9 cursor-pointer items-center gap-2 border-2 border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-muted/60"
                >
                  <Checkbox
                    checked={exportInterfaces.includes(id)}
                    onCheckedChange={(next) => {
                      setDone(false)
                      setExportInterfaces((current) =>
                        next === true
                          ? [...new Set([...current, id])]
                          : current.filter((item) => item !== id)
                      )
                    }}
                  />
                  <span className="font-mono">{label}</span>
                </label>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                className="min-h-8 cursor-pointer border border-border bg-background px-2.5 font-mono text-[11px] font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onClick={() => {
                  setDone(false)
                  setExportInterfaces(interfaces.map(([id]) => id))
                }}
                type="button"
              >
                Pilih semua
              </button>
              <button
                className="min-h-8 cursor-pointer border border-border bg-background px-2.5 font-mono text-[11px] font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-40"
                disabled={exportInterfaces.length === 0}
                onClick={() => {
                  setDone(false)
                  setExportInterfaces([])
                }}
                type="button"
              >
                Kosongkan
              </button>
              {exportInterfaces.length === 0 && (
                <span className="font-mono text-xs text-warning">
                  Pilih minimal satu interface untuk diekspor.
                </span>
              )}
            </div>
          </>
        )}
      </fieldset>
      {error && (
        <Alert className="mt-3" variant="destructive">
          {error}
        </Alert>
      )}
    </section>
  )
}
