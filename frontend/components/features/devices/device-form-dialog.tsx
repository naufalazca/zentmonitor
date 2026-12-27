"use client"

import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  ApiError,
  createDevice,
  discoverDevice,
  fetchCorporates,
  fetchCredentials,
  fetchVendors,
  type Corporate,
  type OLTCredential,
  type TargetConfig,
  type Vendor,
  updateDevice,
} from "@/lib/api"
import {
  NONE,
  initialForm,
  interfaceRows,
  type DeviceFormProps,
  type FormState,
  type InterfaceRow,
} from "./device-form-helpers"
import { DeviceFormFields } from "./device-form-fields"

export function DeviceFormDialog({
  open,
  onOpenChange,
  device,
  prefill,
  onSaved,
}: DeviceFormProps) {
  const [form, setForm] = useState<FormState>(() => initialForm(device, prefill))
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [discovering, setDiscovering] = useState(false)
  const [discoveryError, setDiscoveryError] = useState("")
  const [discoveredInterfaces, setDiscoveredInterfaces] = useState<
    InterfaceRow[]
  >([])
  const [pendingRemoval, setPendingRemoval] = useState<{
    removed: string[]
    labels: Record<string, string>
  } | null>(null)
  const [warning, setWarning] = useState("")
  const [credentials, setCredentials] = useState<OLTCredential[]>([])
  const [corporates, setCorporates] = useState<Corporate[]>([])
  const [vendors, setVendors] = useState<Vendor[]>([])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      const next = initialForm(device, prefill)
      setForm(next)
      setDiscoveredInterfaces(interfaceRows(next.config ?? {}))
      setError("")
      setDiscoveryError("")
      setWarning("")
      setPendingRemoval(null)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [device, prefill, open])

  useEffect(() => {
    if (!open) return
    let active = true
    fetchCredentials()
      .then((list) => {
        if (active) setCredentials(list)
      })
      .catch(() => {
        if (active) setCredentials([])
      })
    return () => {
      active = false
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    let active = true
    fetchCorporates()
      .then((list) => {
        if (active) setCorporates(list)
      })
      .catch(() => {
        if (active) setCorporates([])
      })
    fetchVendors()
      .then((list) => {
        if (active) setVendors(list)
      })
      .catch(() => {
        if (active) setVendors([])
      })
    return () => {
      active = false
    }
  }, [open])

  const kindItems: Record<string, string> = {
    icmp: "ICMP",
    snmp: "SNMP",
    script: "Script",
  }

  const corporateItems = useMemo(
    () => ({
      [NONE]: "Tanpa korporat",
      ...Object.fromEntries(corporates.map((item) => [item.id, item.name])),
    }),
    [corporates]
  )

  const vendorItems = useMemo(
    () => ({
      [NONE]: "Tanpa vendor",
      ...Object.fromEntries(vendors.map((item) => [item.id, item.name])),
    }),
    [vendors]
  )

  const credentialItems = useMemo(
    () => ({
      [NONE]: "None",
      ...Object.fromEntries(
        credentials.map((item) => [
          item.id,
          `${item.name} · ${(item.kind || "cdata").toUpperCase()}`,
        ])
      ),
    }),
    [credentials]
  )

  const config = form.config ?? {}
  const setConfig = (updates: TargetConfig) =>
    setForm((current) => ({
      ...current,
      config: { ...current.config, ...updates },
    }))
  const validate = () => {
    if (!form.name.trim()) return "name required"
    if (form.kind !== "script" && !String(config.host ?? "").trim())
      return "host required"
    if (form.kind === "snmp" && !String(config.community ?? "").trim())
      return "community required"
    if (form.kind === "script" && !String(config.path ?? "").trim())
      return "path required"
    return ""
  }

  const discover = async () => {
    if (
      !String(config.host ?? "").trim() ||
      !String(config.community ?? "").trim()
    ) {
      setDiscoveryError("host and community required")
      return
    }
    setDiscovering(true)
    setDiscoveryError("")
    try {
      const result = await discoverDevice({
        host: String(config.host),
        version: String(config.version ?? "2c"),
        community: String(config.community),
        timeout_seconds: form.timeout_seconds,
      })
      if (!result.ok) {
        setDiscoveryError(
          [result.error, result.hint].filter(Boolean).join(". ")
        )
        return
      }
      const discovered = (result.interfaces ?? []).map((item) => ({
        index: item.index,
        label: item.descr || item.name || `Interface ${item.index}`,
      }))
      const labelMap: Record<string, string> = {}
      for (const item of discovered) labelMap[item.index] = item.label
      setDiscoveredInterfaces((current) => {
        const known = new Set(current.map((row) => row.index))
        const merged = current.map((row) => ({
          index: row.index,
          label: labelMap[row.index] || row.label,
        }))
        for (const item of discovered) {
          if (!known.has(item.index)) merged.push(item)
        }
        return merged
      })
      setConfig({
        groups: result.groups ?? [],
        interface_labels: {
          ...(config.interface_labels ?? {}),
          ...labelMap,
        },
        vendor: result.vendor,
        profile: result.profile,
      })
    } catch (caught) {
      setDiscoveryError(
        caught instanceof Error ? caught.message : "Request failed"
      )
    } finally {
      setDiscovering(false)
    }
  }

  const save = async (confirmRemoved?: string[]): Promise<boolean> => {
    if (!device) return false
    setSaving(true)
    setError("")
    setWarning("")
    try {
      const result = await updateDevice(device.id, form, {
        confirmRemovedInterfaces: confirmRemoved,
      })
      if (result.warnings?.length) {
        setWarning(result.warnings.join(" "))
        onSaved()
        setSaving(false)
        return false
      }
      onSaved()
      onOpenChange(false)
      return true
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        caught.status === 409 &&
        caught.body?.code === "confirm_interface_removal"
      ) {
        setPendingRemoval({
          removed: (caught.body.removed as string[]) ?? [],
          labels: (caught.body.labels as Record<string, string>) ?? {},
        })
        return false
      }
      setError(caught instanceof Error ? caught.message : "Request failed")
      return false
    } finally {
      setSaving(false)
    }
  }

  const submit = async () => {
    const validationError = validate()
    if (validationError) {
      setError(validationError)
      return
    }
    if (device) {
      await save()
      return
    }
    setSaving(true)
    setError("")
    try {
      await createDevice(form)
      onSaved()
      onOpenChange(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Request failed")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-4 p-0 sm:max-w-lg">
        <DialogHeader className="gap-0 px-6 pt-5">
          <DialogTitle className="text-lg tracking-tight">
            {device ? "Ubah device" : "Tambah device"}
          </DialogTitle>
          <DialogDescription>
            {device
              ? "Perbarui konfigurasi polling perangkat."
              : "Daftarkan perangkat baru untuk dipantau."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[64vh] gap-6 overflow-y-auto px-6 pb-2">
          <DeviceFormFields
            device={device}
            form={form}
            config={config}
            setForm={setForm}
            setConfig={setConfig}
            kindItems={kindItems}
            corporateItems={corporateItems}
            vendorItems={vendorItems}
            credentialItems={credentialItems}
            credentials={credentials}
            corporates={corporates}
            vendors={vendors}
            discoveredInterfaces={discoveredInterfaces}
            discovering={discovering}
            discoveryError={discoveryError}
            discover={discover}
          />
          {warning ? (
            <p className="rounded-none border-2 border-warning bg-warning/10 px-3 py-2 text-sm text-warning">
              {warning}
            </p>
          ) : null}
          {pendingRemoval ? (
            <div className="rounded-none border-2 border-destructive bg-destructive/10 px-3 py-3 text-sm">
              <p className="font-medium text-destructive">
                Hentikan polling &amp; hapus metrics interface ini?
              </p>
              <ul className="my-2 list-inside list-disc text-destructive/90">
                {pendingRemoval.removed.map((index) => (
                  <li key={index}>
                    {pendingRemoval.labels[index] || `Interface ${index}`}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Metrics historis interface di atas akan dihapus permanen.
              </p>
              <div className="mt-3 flex gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    const removed = pendingRemoval.removed
                    setPendingRemoval(null)
                    void save(removed)
                  }}
                >
                  Hapus &amp; Simpan
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPendingRemoval(null)}
                >
                  Batal
                </Button>
              </div>
            </div>
          ) : null}
          {error ? (
            <p
              className="rounded-none border-2 border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive"
              role="alert"
            >
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter className="border-t-2 border-border px-6 py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Menyimpan…" : "Simpan device"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}