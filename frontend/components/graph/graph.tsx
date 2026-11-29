"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import { fetchDevices, fetchLatestMetrics, fetchMetrics, type Device, type Metric } from "@/lib/api"

const ranges = [
  { label: "1h", value: 60 * 60 * 1000 },
  { label: "6h", value: 6 * 60 * 60 * 1000 },
  { label: "24h", value: 24 * 60 * 60 * 1000 },
] as const

const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"]

function familyName(metric: Metric) {
  if (metric.display) return metric.display
  if (metric.metric.startsWith("ifIn")) return "Interface RX"
  if (metric.metric.startsWith("ifOut")) return "Interface TX"
  if (metric.metric.startsWith("if")) return "Interfaces"
  return metric.metric
}

function seriesName(metric: Metric) {
  const labels = metric.labels ?? {}
  const name = typeof labels.name === "string" ? labels.name : labels.ifIndex !== undefined ? `Interface ${String(labels.ifIndex)}` : ""
  return name ? `${metric.display || metric.metric} · ${name}` : metric.display || metric.metric
}

function makeChart(metrics: Metric[]) {
  const keys = new Map<string, string>()
  const data = new Map<number, Record<string, number>>()
  for (const point of [...metrics].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) {
    const labels = point.labels ?? {}
    const identity = labels.ifIndex !== undefined ? String(labels.ifIndex) : JSON.stringify(labels)
    const key = `${point.metric}|${identity}`
    const name = keys.get(key) ?? seriesName(point)
    keys.set(key, name)
    const timestamp = Date.parse(point.ts)
    data.set(timestamp, { ...(data.get(timestamp) ?? {}), timestamp, [name]: point.value })
  }
  return { data: [...data.values()], series: [...keys.values()] }
}

function formatTime(value: number) {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(value)
}

function formatValue(value: number) {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 }).format(value)
}

export function Graph() {
  const [devices, setDevices] = useState<Device[]>([])
  const [targetId, setTargetId] = useState("")
  const [latest, setLatest] = useState<Metric[]>([])
  const [selectedGroups, setSelectedGroups] = useState<string[]>([])
  const [points, setPoints] = useState<Metric[]>([])
  const [range, setRange] = useState(ranges[0].value)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const requestId = useRef(0)
  const pointsRef = useRef<Metric[]>([])
  useEffect(() => { pointsRef.current = points }, [points])

  const load = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    const to = new Date()
    try {
      const nextDevices = devices.length ? devices : await fetchDevices()
      if (!devices.length) {
        setDevices(nextDevices)
        setTargetId((current) => current || nextDevices[0]?.id || "")
      }
      const selected = targetId || nextDevices[0]?.id
      if (!selected) {
        setLatest([])
        setPoints([])
        return
      }
      const available = await fetchLatestMetrics(selected)
      if (id !== requestId.current) return
      const names = [...new Set(available.map((item) => item.metric))]
      const historical = (await Promise.all(names.map((metric) => fetchMetrics({ targetId: selected, metric, from: new Date(to.getTime() - range).toISOString(), to: to.toISOString(), limit: 5000 })))).flat()
      if (id !== requestId.current) return
      setLatest(available)
      setSelectedGroups((current) => current.length ? current.filter((name) => [...new Set(available.map(familyName))].includes(name)) : [])
      setPoints(historical)
      setError(null)
      setStale(false)
    } catch (reason) {
      if (id !== requestId.current) return
      setError(reason instanceof Error ? reason.message : "Unable to load graph data")
      setStale(pointsRef.current.length > 0)
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [devices, range, targetId])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const availableGroups = [...new Set(latest.map(familyName))]
  const groups = useMemo(() => {
    const grouped = new Map<string, Metric[]>()
    for (const point of points) {
      const name = familyName(point)
      if (!selectedGroups.includes(name)) continue
      grouped.set(name, [...(grouped.get(name) ?? []), point])
    }
    return [...grouped.entries()].map(([name, values]) => ({ name, chart: makeChart(values) }))
  }, [points, selectedGroups])
  const selectedDevice = devices.find((device) => device.id === targetId)

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"><div><h1 className="text-2xl font-semibold tracking-tight">Metric graph</h1><p className="mt-1 text-sm text-muted-foreground">{selectedDevice?.name || "Select a device"} · {availableGroups.length} metric groups</p></div><button className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border bg-background px-3.5 py-2 text-sm font-medium shadow-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50" onClick={() => void load()} disabled={loading} type="button"><RefreshCw aria-hidden="true" className={`size-4 ${loading ? "animate-spin" : ""}`} /> Refresh</button></div>
      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">{error}{stale && " Showing stale data."}</div>}
      <div className="rounded-xl border bg-background p-4 shadow-xs sm:p-5"><div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><label className="grid max-w-xl flex-1 gap-2 text-sm font-medium" htmlFor="graph-device">Device<select className="min-h-11 rounded-md border bg-background px-3.5 py-2 text-sm font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" id="graph-device" value={targetId} onChange={(event) => setTargetId(event.target.value)}><option value="">Select device</option>{devices.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label><fieldset className="grid gap-2"><legend className="text-sm font-medium">Range</legend><div className="flex min-h-11 rounded-md border p-1">{ranges.map((item) => <button className={`min-w-12 rounded px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${range === item.value ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`} key={item.label} onClick={() => setRange(item.value)} type="button">{item.label}</button>)}</div></fieldset></div><fieldset className="mt-5 border-t pt-4"><legend className="text-sm font-medium">Metrics to display</legend><div className="mt-3 flex flex-wrap gap-2">{availableGroups.map((name) => <label className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors ${selectedGroups.includes(name) ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"}`} key={name}><input className="size-4 accent-primary" type="checkbox" checked={selectedGroups.includes(name)} onChange={() => setSelectedGroups((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name])} />{name}</label>)}</div>{!availableGroups.length && <p className="mt-3 text-sm text-muted-foreground">No metrics available for this device.</p>}</fieldset></div>
      {loading && !groups.length ? <div className="flex h-56 items-center justify-center rounded-xl border bg-background text-sm text-muted-foreground">Loading metric data…</div> : !groups.length ? <div className="flex h-56 items-center justify-center rounded-xl border bg-background px-5 text-center text-sm text-muted-foreground">Belum ada metric untuk device ini</div> : <div className="grid gap-5 xl:grid-cols-2">{groups.map(({ name, chart }) => <article className="min-w-0 overflow-hidden rounded-xl border bg-background shadow-xs" key={name}><div className="border-b px-5 py-4"><h2 className="font-semibold">{name}</h2><p className="mt-1 text-xs text-muted-foreground">{chart.series.length} series</p></div><div className="h-[320px] w-full p-4"><ResponsiveContainer height="100%" width="100%"><LineChart data={chart.data} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}><CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="timestamp" domain={["dataMin", "dataMax"]} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} tickFormatter={formatTime} tickLine={{ stroke: "var(--muted-foreground)" }} type="number" /><YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} tickFormatter={formatValue} tickLine={{ stroke: "var(--muted-foreground)" }} /><Tooltip formatter={(value, series) => [formatValue(Number(value)), String(series)]} labelFormatter={(value) => formatTime(Number(value))} /><Legend />{chart.series.map((series, index) => <Line dataKey={series} dot={false} key={series} stroke={colors[index % colors.length]} strokeWidth={2} type="monotone" />)}</LineChart></ResponsiveContainer></div></article>)}</div>}
    </section>
  )
}
