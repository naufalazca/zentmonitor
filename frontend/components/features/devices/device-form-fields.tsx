"use client"

import { Radar, RefreshCw } from "lucide-react"
import { type Dispatch, type SetStateAction } from "react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
  type Corporate,
  type Device,
  type OLTCredential,
  type TargetConfig,
  type Vendor,
} from "@/lib/api"

import {
  NONE,
  OLT_SCRIPT_PATH,
  groups,
  type FormState,
  type InterfaceRow,
} from "./device-form-helpers"

function SectionLabel({ children }: { children: string }) {
  return (
    <p className="font-mono text-xs font-medium tracking-wider text-muted-foreground uppercase">
      {children}
    </p>
  )
}

export function DeviceFormFields({
  device,
  form,
  config,
  setForm,
  setConfig,
  kindItems,
  corporateItems,
  vendorItems,
  credentialItems,
  credentials,
  corporates,
  vendors,
  discoveredInterfaces,
  discovering,
  discoveryError,
  discover,
}: {
  device: Device | null
  form: FormState
  config: TargetConfig
  setForm: Dispatch<SetStateAction<FormState>>
  setConfig: (updates: TargetConfig) => void
  kindItems: Record<string, string>
  corporateItems: Record<string, string>
  vendorItems: Record<string, string>
  credentialItems: Record<string, string>
  credentials: OLTCredential[]
  corporates: Corporate[]
  vendors: Vendor[]
  discoveredInterfaces: InterfaceRow[]
  discovering: boolean
  discoveryError: string
  discover: () => void
}) {
  const corporateId = form.corporate_id ?? ""

  return (
    <>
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
            <div className="grid gap-2">
              <Label htmlFor="device-sla-target">Target SLA (%)</Label>
              <Input
                id="device-sla-target"
                inputMode="decimal"
                placeholder="kosong = target global"
                value={form.sla_target_pct ? form.sla_target_pct : ""}
                onChange={(event) =>
                  setForm({
                    ...form,
                    sla_target_pct:
                      event.target.value === ""
                        ? 0
                        : Number(event.target.value),
                  })
                }
              />
              <p className="text-xs text-muted-foreground">
                Kosongkan untuk memakai target global di Pengaturan → SLA.
              </p>
            </div>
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
                        // path only when still empty.
                        if (id && kind === "cdata") {
                          if (!String(currentCfg.path ?? "").trim())
                            nextCfg.path = OLT_SCRIPT_PATH
                        }
                        return {
                          ...current,
                          config: nextCfg,
                          interval_seconds: 300,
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
                  disabled
                  readOnly
                  value={form.timeout_seconds}
                />
                <p className="text-xs text-muted-foreground">
                  Seragam, tidak bisa diubah.
                </p>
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
    </>
  )
}
