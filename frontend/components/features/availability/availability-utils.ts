import type { AvailabilityDay, AvailabilitySegment } from "@/lib/api"

export function localDate(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  return new Date(year, month - 1, day)
}

export function formatDate(value: string) {
  return localDate(value).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  })
}

export function formatDateLong(value: string) {
  return localDate(value).toLocaleDateString("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
  })
}

export function formatDuration(seconds: number) {
  if (seconds <= 0) return "0 dtk"
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  const parts: string[] = []
  if (days) parts.push(`${days} hari`)
  if (hours) parts.push(`${hours} jam`)
  if (minutes) parts.push(`${minutes} mnt`)
  if (!days && !hours && secs) parts.push(`${secs} dtk`)
  return parts.join(" ")
}

// Offset 0 ends at now; a past month ends at its last local midnight.
export function monthRange(offset: number, now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const end =
    offset === 0
      ? now
      : new Date(now.getFullYear(), now.getMonth() + offset + 1, 1)
  return { from: from.toISOString(), to: end.toISOString() }
}

// ponytail: six fixed months; extend the picker only when older history is needed.
export function monthOptions(count: number, now = new Date()) {
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1)
    return {
      offset: -i,
      label: date.toLocaleDateString("id-ID", {
        month: "long",
        year: "numeric",
      }),
    }
  })
}

// Nulls only align the first day to a Monday-first week; they are not no-data days.
export function calendarCells(days: AvailabilityDay[]) {
  if (days.length === 0) return []
  const offset = (localDate(days[0].date).getDay() + 6) % 7
  return [...Array.from({ length: offset }, () => null), ...days]
}

export function dayBounds(date: string) {
  const start = localDate(date)
  return {
    start,
    end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1),
  }
}

export function overlapSeconds(
  segment: Pick<AvailabilitySegment, "start" | "end">,
  start: Date,
  end: Date
) {
  const from = Math.max(new Date(segment.start).getTime(), start.getTime())
  const to = Math.min(new Date(segment.end).getTime(), end.getTime())
  return Math.max(0, Math.round((to - from) / 1000))
}
