"use client"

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
  type Corporate,
  type Device,
  type DeviceInput,
  type OLTCredential,
  type TargetConfig,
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

function initialForm(device: Device | null): FormState {
  return {
    name: device?.name ?? "",
    kind: device?.kind ?? "icmp",
    config: {
      ...(device?.config ?? {}),
      version: device?.config?.version ?? "2c",
    },
    interval_seconds: device?.interval_seconds ?? 300,
    timeout_seconds: device?.timeout_seconds ?? 10,
    enabled: device?.enabled ?? true,
    corporate_id: device?.corporate_id ?? "",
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
    if (
      config.count !== undefined &&
      (Number(config.count) < 1 || Number(config.count) > 20)
    )
      return "count must be between 1 and 20"
    if (
      config.size !== undefined &&
      (Number(config.size) < 24 || Number(config.size) > 65500)
    )
      return "size must be between 24 and 65500"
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
      <DialogContent className="max-h-[90vh] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg tracking-tight">
            {device ? "Ubah device" : "Tambah device"}
          </DialogTitle>
          <DialogDescription>
            {device
              ? "Perbarui konfigurasi polling perangkat."
              : "Daftarkan perangkat baru untuk dipantau."}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 grid max-h-[64vh] gap-5 overflow-y-auto px-1">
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
          {form.kind !== "script" ? (
            <div className="grid gap-2">
              <Label htmlFor="device-host">Host</Label>
              <Input
                id="device-host"
                placeholder="mis. 10.0.0.1 atau host.domain"
                value={String(config.host ?? "")}
                onChange={(event) => setConfig({ host: event.target.value })}
              />
            </div>
          ) : null}
          {device && (device.ip_asn || device.as_name || device.country) ? (
            <div className="rounded-md border border-border bg-card/50 px-3 py-2 text-sm">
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
          <div className="grid gap-2">
            <Label>Korporat</Label>
            <Select
              items={corporateItems}
              value={form.corporate_id ?? NONE}
              onValueChange={(value) => {
                const id = value && value !== NONE ? value : ""
                setForm({ ...form, corporate_id: id })
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Unassigned</SelectItem>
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
          {form.kind === "icmp" ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor="device-count">Jumlah paket</Label>
                <Input
                  id="device-count"
                  type="number"
                  min="1"
                  max="20"
                  placeholder="1–20"
                  value={config.count ?? ""}
                  onChange={(event) =>
                    setConfig({
                      count: event.target.value
                        ? Number(event.target.value)
                        : undefined,
                    })
                  }
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="device-size">Ukuran paket</Label>
                <Input
                  id="device-size"
                  type="number"
                  min="24"
                  max="65500"
                  placeholder="24–65500"
                  value={config.size ?? ""}
                  onChange={(event) =>
                    setConfig({
                      size: event.target.value
                        ? Number(event.target.value)
                        : undefined,
                    })
                  }
                />
              </div>
            </>
          ) : null}
          {form.kind === "snmp" ? (
            <>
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
                  value={String(config.community ?? "")}
                  onChange={(event) =>
                    setConfig({ community: event.target.value })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Label>Penemuan SNMP</Label>
                  <p className="text-xs text-muted-foreground">
                    Pilih interface dan grup dari perangkat.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={discover}
                  disabled={discovering}
                >
                  {discovering ? "Menemukan…" : "Temukan"}
                </Button>
              </div>
              {discoveryError ? (
                <p className="text-sm text-destructive">{discoveryError}</p>
              ) : null}
              {config.vendor || config.profile ? (
                <div className="rounded-md border border-border bg-card/50 px-3 py-2 text-sm">
                  <p>Vendor: {String(config.vendor ?? "Tidak diketahui")}</p>
                  <p className="text-muted-foreground">
                    Profil: {String(config.profile ?? "Tidak terdeteksi")}
                  </p>
                </div>
              ) : null}
              <div className="grid gap-2">
                <Label>Grup</Label>
                <div className="grid grid-cols-2 gap-2">
                  {groups.map((group) => (
                    <label
                      className="flex items-center gap-2 text-sm"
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
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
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
                        variant="outline"
                        size="sm"
                        onClick={() => setConfig({ interfaces: [] })}
                      >
                        Kosongkan
                      </Button>
                    </div>
                  ) : null}
                </div>
                {discoveredInterfaces.length ? (
                  <div className="grid max-h-48 gap-2 overflow-y-auto rounded-md border p-3">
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
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Belum ada interface terpilih. Klik Discover untuk memuat
                    daftar interface perangkat.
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
                  placeholder="scripts/olt_cdata/cdata.py"
                  value={String(config.path ?? "")}
                  onChange={(event) => setConfig({ path: event.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label>Kredensial OLT (C-DATA)</Label>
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
                    <SelectItem value={NONE}>None</SelectItem>
                    {credentials.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name} · {(item.kind || "cdata").toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Opsional. Kredensial di-inject sebagai env
                  OLT_HOST/PORT/USER/PASS.
                </p>
              </div>
            </>
          ) : null}
          <div className="grid grid-cols-[1fr_1fr] gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="device-interval">Interval (detik)</Label>
              <Input
                id="device-interval"
                type="number"
                min="1"
                value={form.interval_seconds}
                onChange={(event) =>
                  setForm({
                    ...form,
                    interval_seconds: Number(event.target.value),
                  })
                }
              />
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
          <label className="flex items-center justify-between rounded-xl bg-input/50 px-4 py-3 text-sm">
            <span className="font-medium">Aktif</span>
            <Switch
              checked={form.enabled}
              onCheckedChange={(enabled) => setForm({ ...form, enabled })}
            />
          </label>
          {warning ? (
            <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              {warning}
            </p>
          ) : null}
          {pendingRemoval ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-3 text-sm">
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
            <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter className="border-t border-border/60 pt-4">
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
