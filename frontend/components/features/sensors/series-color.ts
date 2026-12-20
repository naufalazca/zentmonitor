// Series colors come from the theme chart tokens so they track light/dark mode
// instead of being hardcoded. A series is colored by its metric name, never by
// its position, so reordering data or opening another interface keeps the same
// metric the same color. Download (ifIn*) is always green, upload (ifOut*) red.
// Only the neutral chart tokens. Semantic success/destructive stay reserved for
// ifIn*/ifOut*, so an unrelated metric never looks like a download/upload/error.
const palette = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--color-info)",
  "var(--color-warning)",
  "var(--primary)",
]

export function seriesColor(
  metric: string = "",
  direction?: "down" | "up"
) {
  // Traffic direction comes from the metric template, not the name prefix, so a
  // renamed vendor metric still gets the download-green / upload-red cue.
  if (direction === "down") return "var(--color-success)"
  if (direction === "up") return "var(--color-destructive)"
  let hash = 0
  for (let i = 0; i < metric.length; i++) {
    hash = (Math.imul(hash, 31) + metric.charCodeAt(i)) | 0
  }
  return palette[Math.abs(hash) % palette.length]
}
