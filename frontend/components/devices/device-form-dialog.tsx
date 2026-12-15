"use client"

import { Radar, RefreshCw } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  ApiError,
  createDevice,
  discoverDevice,
  fetchCorporates,
  fetchCredentials,
  fetchVendors,
  type Corporate,
  type Device,
  type DeviceInput,
  type OLTCredential,
  type TargetConfig,
  type Vendor,
  updateDevice,
} from "@/lib/api"

const groups = ["system", "cpu", "memory", "interfaces", "health"]
const NONE = "__none__"
const OLT_SCRIPT_PATH = "scripts/olt_cdata/cdata.py"

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  device: Device | null
  onSaved: () => void
}

type FormState = DeviceInput

type InterfaceRow = { index: string; label: string }

function SectionLabel({ children }: { children: string }) {
  return (
    <p className="font-mono text-xs font-medium tracking-wider text-muted-foreground uppercase">
      {children}
    </p>
  )
}

function initialForm(device: Device | null): FormState {
  return {
    name: device?.name ?? "",
    kind: device?.kind ?? "icmp",
    config: {
      ...(device?.config ?? {}),
      version: device?.config?.version ?? "2c",
    },
    interval_seconds: device?.interval_seconds ?? 60,
    timeout_seconds: device?.timeout_seconds ?? 10,
    enabled: device?.enabled ?? true,
    corporate_id: device?.corporate_id ?? "",
    vendor_id: device?.vendor_id ?? "",
    circuit_id: device?.circuit_id ?? "",
  }
}

function interfaceRows(config: TargetConfig): InterfaceRow[] {
  const labels = (config.interface_labels ?? {}) as Record<string, string>
  const indexes = new Set<string>([
    ...(config.interfaces ?? []),
    ...Object.keys(labels),
  ])
  return [...indexes].map((index) => ({
    index,
    label: labels[index] || `Interface ${index}`,
  }))
}

export function DeviceFormDialog({
  open,
  onOpenChange,
  device,
  onSaved,
}: Props) {
  const [form, setForm] = useState<FormState>(() => initialForm(device))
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
      const next = initialForm(device)
      setForm(next)
      setDiscoveredInterfaces(interfaceRows(next.config ?? {}))
      setError("")
      setDiscoveryError("")
      setWarning("")
      setPendingRemoval(null)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [device, open])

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

  const corporateId = form.corporate_id ?? ""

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
          <section className="grid gap-4">
            <SectionLabel>Identitas</SectionLabel>
            <div className="grid gap-2">
              <Label htmlFor="device-name">Nama</Label>
              <Input
                id="device-name"
                placeholder="mis. Core Switch Lt.2"
                value={form.name}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label>Tipe</Label>
                <Select
                  items={kindItems}
                  value={form.kind}
                  onValueChange={(value) => {
                    if (!value) return
                    setForm({
                      ...form,
                      kind: value as FormState["kind"],
                      config: {
                        ...(form.config ?? {}),
                        ...(value === "snmp" ? { version: "2c" } : {}),
                      },
                    })
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="icmp">ICMP</SelectItem>
                    <SelectItem value="snmp">SNMP</SelectItem>
                    <SelectItem value="script">Script</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="device-host">Host</Label>
                <Input
                  id="device-host"
                  placeholder={
                    form.kind === "script"
                      ? "dari kredensial OLT"
                      : "mis. 10.0.0.1"
                  }
                  disabled={form.kind === "script"}
                  value={String(
                    form.kind === "script"
                      ? (device?.credential_host ?? "")
                      : (config.host ?? "")
                  )}
                  readOnly={form.kind === "script"}
                  onChange={(event) => setConfig({ host: event.target.value })}
                />
              </div>
            </div>
            {device && (device.ip_asn || device.as_name || device.country) ? (
              <div className="border-2 border-border bg-card px-3 py-2 text-sm">
                <p className="text-xs text-muted-foreground">Pemilik IP</p>
                <p>
                  {[device.ip_asn, device.as_name]
                    .filter(Boolean)
                    .join(" · ") || "Tidak diketahui"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[device.country || device.country_code, device.as_domain]
                    .filter(Boolean)
                    .join(" · ") || "Negara tidak diketahui"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Diperbarui otomatis saat host diubah.{" "}
                  <a
                    className="underline underline-offset-2 hover:text-foreground"
                    href="https://ipinfo.io"
                    rel="noreferrer"
                    target="_blank"
                  >
                    powered by IPinfo
                  </a>
                </p>
              </div>
            ) : null}
          </section>
          <section className="grid gap-4">
            <SectionLabel>Akses</SectionLabel>
            <div className="grid gap-2">
              <Label>Korporat</Label>
              <Select
                items={corporateItems}
                value={corporateId || NONE}
                onValueChange={(value) => {
                  const id = value && value !== NONE ? value : ""
                  setForm({ ...form, corporate_id: id })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Tanpa korporat</SelectItem>
                  {corporates.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Client hanya melihat device milik korporatnya.
              </p>
            </div>
            <div className="grid gap-2">
              <Label>Vendor</Label>
              <Select
                items={vendorItems}
                value={form.vendor_id || NONE}
                onValueChange={(value) => {
                  const id = value && value !== NONE ? value : ""
                  setForm({ ...form, vendor_id: id })
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Tanpa vendor</SelectItem>
                  {vendors.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Kosongkan bila device tidak melewati link vendor.
              </p>
            </div>
            {form.vendor_id ? (
              <div className="grid gap-2">
                <Label htmlFor="device-circuit">CID (Circuit ID)</Label>
                <Input
                  id="device-circuit"
                  placeholder="mis. SPD-0123456"
                  value={form.circuit_id ?? ""}
                  onChange={(event) =>
                    setForm({ ...form, circuit_id: event.target.value })
                  }
                />
                <p className="text-xs text-muted-foreground">
                  Nomor sirkuit dari vendor untuk link device ini.
                </p>
              </div>
            ) : null}
          </section>
          <section className="grid gap-4">
            <SectionLabel>Pemantauan</SectionLabel>
            {form.kind === "icmp" ? (
              <p className="text-xs text-muted-foreground">
                Ping standar: 4 paket × 56 byte setiap interval.
              </p>
            ) : null}
            {form.kind === "snmp" ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-2">
                    <Label>Versi</Label>
                    <Select
                      items={{ "1": "1", "2c": "2c" }}
                      value={String(config.version ?? "2c")}
                      onValueChange={(value) => {
                        if (value) setConfig({ version: value })
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1">1</SelectItem>
                        <SelectItem value="2c">2c</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="device-community">Community</Label>
                    <Input
                      id="device-community"
                      placeholder="public"
                      value={String(config.community ?? "")}
                      onChange={(event) =>
                        setConfig({ community: event.target.value })
                      }
                    />
                  </div>
                </div>
                <div className="border-2 border-border bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label>Penemuan SNMP</Label>
                      <p className="text-xs text-muted-foreground">
                        Pilih interface dan grup dari perangkat.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={discover}
                      disabled={discovering}
                    >
                      {discovering ? (
                        <RefreshCw className="size-4 animate-spin" />
                      ) : (
                        <Radar className="size-4" />
                      )}
                      {discovering ? "Menemukan…" : "Temukan"}
                    </Button>
                  </div>
                  {discoveryError ? (
                    <p className="mt-2 text-sm text-destructive">
                      {discoveryError}
                    </p>
                  ) : null}
                  {config.vendor || config.profile ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Vendor: {String(config.vendor ?? "?")} · Profil:{" "}
                      {String(config.profile ?? "tidak terdeteksi")}
                    </p>
                  ) : null}
                </div>
                <div className="grid gap-2">
                  <Label>Grup</Label>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-2 border-border bg-card p-3 sm:grid-cols-3">
                    {groups.map((group) => (
                      <label
                        className="flex items-center gap-2 text-sm capitalize"
                        key={group}
                      >
                        <Checkbox
                          checked={(config.groups ?? []).includes(group)}
                          onCheckedChange={(checked) =>
                            setConfig({
                              groups: checked
                                ? [...(config.groups ?? []), group]
                                : (config.groups ?? []).filter(
                                    (item) => item !== group
                                  ),
                            })
                          }
                        />
                        {group}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label>Interface</Label>
                    {discoveredInterfaces.length ? (
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() =>
                            setConfig({
                              interfaces: discoveredInterfaces.map(
                                (item) => item.index
                              ),
                            })
                          }
                        >
                          Pilih semua
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => setConfig({ interfaces: [] })}
                        >
                          Kosongkan
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  {discoveredInterfaces.length ? (
                    <div className="grid max-h-48 gap-x-3 gap-y-2 overflow-y-auto border-2 border-border bg-card p-3 sm:grid-cols-2">
                      {discoveredInterfaces.map((item) => (
                        <label
                          className="flex items-center gap-2 text-sm"
                          key={item.index}
                        >
                          <Checkbox
                            checked={(config.interfaces ?? []).includes(
                              item.index
                            )}
                            onCheckedChange={(checked) =>
                              setConfig({
                                interfaces: checked
                                  ? [...(config.interfaces ?? []), item.index]
                                  : (config.interfaces ?? []).filter(
                                      (value) => value !== item.index
                                    ),
                              })
                            }
                          />
                          <span className="truncate" title={item.label}>
                            {item.label}
                          </span>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-none border-2 border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                      Klik Temukan untuk memuat daftar interface perangkat.
                    </p>
                  )}
                </div>
              </>
            ) : null}
            {form.kind === "script" ? (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="device-path">Path Python</Label>
                  <Input
                    id="device-path"
                    className="font-mono text-xs"
                    placeholder="scripts/olt_cdata/cdata.py"
                    value={String(config.path ?? "")}
                    onChange={(event) =>
                      setConfig({ path: event.target.value })
                    }
                  />
                </div>
                <div className="grid gap-2">
                  <Label>Kredensial OLT</Label>
                  <Select
                    items={credentialItems}
                    value={String(config.credential_id ?? NONE)}
                    onValueChange={(value) => {
                      const id = value && value !== NONE ? value : undefined
                      const kind = credentials.find((c) => c.id === id)?.kind
                      setForm((current) => {
                        const currentCfg = current.config ?? {}
                        const nextCfg: TargetConfig = {
                          ...currentCfg,
                          credential_id: id,
                        }
                        // Picking an OLT credential implies its scraper: fill the
                        // path/timeout only when still empty/default.
                        if (id && kind === "cdata") {
                          if (!String(currentCfg.path ?? "").trim())
                            nextCfg.path = OLT_SCRIPT_PATH
                        }
                        return {
                          ...current,
                          config: nextCfg,
                          timeout_seconds:
                            id && current.timeout_seconds <= 10
                              ? 300
                              : current.timeout_seconds,
                          interval_seconds:
                            id && current.interval_seconds <= 60
                              ? 360
                              : current.interval_seconds,
                        }
                      })
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Tanpa kredensial</SelectItem>
                      {credentials.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name} · {(item.kind || "cdata").toUpperCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Opsional. Di-inject sebagai env OLT_HOST/PORT/USER/PASS.
                  </p>
                </div>
              </>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="device-interval">Interval</Label>
                <Input
                  id="device-interval"
                  disabled
                  readOnly
                  value={`${form.interval_seconds} detik`}
                />
                <p className="text-xs text-muted-foreground">
                  Seragam, tidak bisa diubah.
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="device-timeout">Timeout (detik)</Label>
                <Input
                  id="device-timeout"
                  type="number"
                  min="1"
                  value={form.timeout_seconds}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      timeout_seconds: Number(event.target.value),
                    })
                  }
                />
              </div>
            </div>
            <label className="flex items-center justify-between border-2 border-border bg-card px-3 py-2.5 text-sm">
              <span className="font-medium">Aktif</span>
              <Switch
                checked={form.enabled}
                onCheckedChange={(enabled) => setForm({ ...form, enabled })}
              />
            </label>
          </section>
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
