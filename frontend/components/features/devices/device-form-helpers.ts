import { type Device, type DeviceInput, type TargetConfig } from "@/lib/api"

export const groups = ["system", "cpu", "memory", "interfaces", "health"]
export const NONE = "__none__"
export const OLT_SCRIPT_PATH = "scripts/olt_cdata/cdata.py"

export type FormState = DeviceInput
export type InterfaceRow = { index: string; label: string }

export type DeviceFormProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  device: Device | null
  onSaved: () => void
}

export function initialForm(device: Device | null): FormState {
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
    vendor_id: device?.vendor_id ?? "",
    circuit_id: device?.circuit_id ?? "",
  }
}

export function interfaceRows(config: TargetConfig): InterfaceRow[] {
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
