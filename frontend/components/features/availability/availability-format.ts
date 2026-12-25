import type { SLASettings, TargetAvailability } from "@/lib/api"

export function statusLabel(status: TargetAvailability["current_status"]) {
  if (status === "up") return "Operasional"
  if (status === "down") return "Gangguan"
  return "Tanpa data"
}

export function sofLabel(sof?: string): string {
  if (sof === "kita") return "Kita"
  if (sof === "vendor") return "Vendor"
  if (sof === "pelanggan") return "Pelanggan"
  return ""
}

export function excludedSoFLabels(policy?: SLASettings): string[] {
  if (!policy) return []
  const excluded: string[] = []
  if (!policy.count_kita) excluded.push("Kita")
  if (!policy.count_vendor) excluded.push("Vendor")
  if (!policy.count_pelanggan) excluded.push("Pelanggan")
  if (!policy.count_unclassified) excluded.push("Belum diklasifikasi")
  return excluded
}
