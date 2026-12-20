"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { PageHeader } from "@/components/layout/page-layout"
import { Filters } from "./availability-filters"
import { toLocalInput } from "@/lib/datetime"
import { useSession } from "@/hooks/use-session"
import {
  browserTimeZone,
  fetchAvailability,
  fetchCorporates,
  fetchTargets,
  type AvailabilityReport,
  type AvailabilitySegment,
} from "@/lib/api"
import { monthOptions, monthRange } from "./availability-utils"

type Prefill = {
  targetId: string
  startedAt: string
  endedAt: string
}

export function Availability() {
  const [report, setReport] = useState<AvailabilityReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [prefill, setPrefill] = useState<Prefill | null>(null)
  const [prefillOpen, setPrefillOpen] = useState(false)
  const [monthOffset, setMonthOffset] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [group, setGroup] = useState("all")
  const [corporateNames, setCorporateNames] = useState<Record<string, string>>(
    {}
  )
  const [targetGroup, setTargetGroup] = useState<Record<string, string>>({})
  const requestId = useRef(0)
  const session = useSession()
  const editable = session?.role === "superadmin" || session?.role === "manager"
  const months = useMemo(() => monthOptions(6), [])
  const timezone = useMemo(() => browserTimeZone(), [])

  const load = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    setError("")
    try {
      const next = await fetchAvailability({
        ...monthRange(monthOffset),
        tz: browserTimeZone(),
      })
      if (requestId.current === id) setReport(next)
    } catch (caught) {
      if (requestId.current === id) {
        setError(caught instanceof Error ? caught.message : "Request failed")
      }
    } finally {
      if (requestId.current === id) setLoading(false)
    }
  }, [monthOffset])

  useEffect(() => {
    // Timer keeps synchronous setState out of the effect body; newest request wins.
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  useEffect(() => {
    let alive = true
    void (async () => {
      const [corps, targets] = await Promise.all([
        fetchCorporates().catch(() => []),
        fetchTargets().catch(() => []),
      ])
      if (!alive) return
      setCorporateNames(
        Object.fromEntries(corps.map((item) => [item.id, item.name] as const))
      )
      setTargetGroup(
        Object.fromEntries(
          targets
            .filter((item) => item.corporate_id)
            .map((item) => [item.id, item.corporate_id as string] as const)
        )
      )
    })()
    return () => {
      alive = false
    }
  }, [])

  const devices = report?.devices ?? []
  const filtered = devices.filter((device) => {
    if (group === "all") return true
    const corporateId = targetGroup[device.target_id]
    return group === "none" ? !corporateId : corporateId === group
  })
  const selected =
    filtered.find((device) => device.target_id === selectedId) ??
    filtered[0] ??
    null
  const monthLabel =
    months.find((month) => month.offset === monthOffset)?.label ?? "—"
  const monthItems = Object.fromEntries(
    months.map((month) => [String(month.offset), month.label])
  )
  const deviceItems = Object.fromEntries(
    filtered.map((device) => [device.target_id, device.name])
  )

  const record = (segment: AvailabilitySegment) => {
    if (!selected) return
    setPrefill({
      targetId: selected.target_id,
      startedAt: toLocalInput(segment.start),
      endedAt: segment.ongoing ? "" : toLocalInput(segment.end),
    })
    setPrefillOpen(true)
  }

  return (
    <>
      <PageHeader
        description="Rekaman uptime dan gangguan per device dari sampel polling icmp.up."
        title="Ketersediaan"
      />
      <Filters
        loading={loading}
        error={error}
        report={report}
        monthOffset={monthOffset}
        setMonthOffset={setMonthOffset}
        group={group}
        setGroup={setGroup}
        selected={selected}
        setSelectedId={setSelectedId}
        filtered={filtered}
        corporateNames={corporateNames}
        months={months}
        monthItems={monthItems}
        deviceItems={deviceItems}
        monthLabel={monthLabel}
        timezone={timezone}
        editable={editable}
        prefill={prefill}
        prefillOpen={prefillOpen}
        setPrefillOpen={setPrefillOpen}
        setPrefill={setPrefill}
        load={load}
        record={record}
      />
    </>
  )
}
