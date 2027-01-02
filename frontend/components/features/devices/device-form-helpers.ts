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
  prefill?: Partial<FormState> | null
  onSaved: () => void
}

export function initialForm(
  device: Device | null,
  prefill?: Partial<FormState> | null
): FormState {
  if (!device && prefill) {
    return {
      name: prefill.name ?? "",
      kind: prefill.kind ?? "icmp",
      config: {
        ...(prefill.config ?? {}),
        version: prefill.config?.version ?? "2c",
      },
      interval_seconds: prefill.interval_seconds ?? 300,
      timeout_seconds: prefill.timeout_seconds ?? 25,
      enabled: prefill.enabled ?? true,
      corporate_id: prefill.corporate_id ?? "",
      vendor_id: prefill.vendor_id ?? "",
      circuit_id: prefill.circuit_id ?? "",
      sla_target_pct: prefill.sla_target_pct ?? 0,
    }
  }
  return {
    name: device?.name ?? "",
    kind: device?.kind ?? "icmp",
    config: {
      ...(device?.config ?? {}),
      version: device?.config?.version ?? "2c",
    },
    interval_seconds: device?.interval_seconds ?? 300,
    timeout_seconds: 25,
    enabled: device?.enabled ?? true,
    corporate_id: device?.corporate_id ?? "",
    vendor_id: device?.vendor_id ?? "",
    circuit_id: device?.circuit_id ?? "",
    sla_target_pct: device?.sla_target_pct ?? 0,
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
