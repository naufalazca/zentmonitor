import type { TargetAvailability } from "@/lib/api"

export function statusLabel(status: TargetAvailability["current_status"]) {
  if (status === "up") return "Operasional"
  if (status === "down") return "Gangguan"
  return "Tanpa data"
}
