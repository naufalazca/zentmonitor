"use client"

import { RefreshCw, Search } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { DeviceFormDialog } from "@/components/features/devices/device-form-dialog"
import { PageLayout } from "@/components/layout/page-layout"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { LoadingState } from "@/components/ui/spinner"
import { useSession } from "@/hooks/use-session"
import {
  fetchTopology,
  fetchTopologyScanStatus,
  resetTopologyLayout,
  saveTopologyLayout,
  triggerTopologyScan,
  type DeviceInput,
  type TopologyGraph,
  type TopologyNode,
  type TopologyNodePosition,
  type TopologyScanStatus,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import { TopologyCanvas } from "./topology-canvas"
import { computeTreeLayout, type LayoutDirection } from "./topology-layout"
import { TopologyTable } from "./topology-table"
import { dedupeVisualEdges, unmanagedPrefill } from "./topology-utils"

const protocolItems = {
  all: "Protokol: Semua",
  lldp: "LLDP",
  mikrotik: "MikroTik",
  cdp: "CDP",
}

export function TopologyPageContent() {
  const session = useSession()
  const canView =
    session?.role === "superadmin" || session?.role === "manager"

  const [graph, setGraph] = useState<TopologyGraph | null>(null)
  const [scanStatus, setScanStatus] = useState<TopologyScanStatus>({
    running: false,
    scanned: 0,
    total: 0,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [protocol, setProtocol] = useState("all")
  const [showUnmanaged, setShowUnmanaged] = useState(true)
  const [showStale, setShowStale] = useState(true)
  const [showTraffic, setShowTraffic] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [direction, setDirection] = useState<LayoutDirection>("TB")
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(
    () => new Set()
  )
  const [view, setView] = useState<"map" | "table">("map")
  const [selectedType, setSelectedType] = useState<"node" | "edge" | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null)
  const [customPositions, setCustomPositions] = useState<Record<
    string,
    TopologyNodePosition
  > | null>(null)
  const [fitNonce, setFitNonce] = useState(0)
  const [layoutSavedMsg, setLayoutSavedMsg] = useState("")
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null)
  const [monitorModalOpen, setMonitorModalOpen] = useState(false)
  const [monitorPrefill, setMonitorPrefill] =
    useState<Partial<DeviceInput> | null>(null)

  const fetchingRef = useRef(false)
  const draggingRef = useRef(false)
  const initialLoadedRef = useRef(false)
  const scanJustFinishedRef = useRef(false)
  const customPositionsRef = useRef<Record<string, TopologyNodePosition> | null>(
    null
  )
  const effectivePositionsRef = useRef<Record<string, TopologyNodePosition>>({})
  const msgTimerRef = useRef<number | null>(null)

  useEffect(() => {
    customPositionsRef.current = customPositions
  }, [customPositions])

  const flashMsg = useCallback((msg: string) => {
    setLayoutSavedMsg(msg)
    if (msgTimerRef.current) window.clearTimeout(msgTimerRef.current)
    msgTimerRef.current = window.setTimeout(() => setLayoutSavedMsg(""), 2400)
  }, [])

  const load = useCallback(async () => {
    if (!canView || fetchingRef.current) return
    fetchingRef.current = true
    try {
      const next = await fetchTopology()
      setGraph(next)
      setScanStatus(next.scan_status)
      setError("")

      const savedPos: Record<string, TopologyNodePosition> = {}
      let allHaveSaved = next.nodes.length > 0 && Boolean(next.layout_updated_at)
      for (const node of next.nodes) {
        if (node.position) {
          savedPos[node.id] = node.position
        } else {
          allHaveSaved = false
        }
      }

      if (!initialLoadedRef.current) {
        initialLoadedRef.current = true
        setCustomPositions(allHaveSaved ? savedPos : null)
        setFitNonce((n) => n + 1)
      } else if (scanJustFinishedRef.current) {
        scanJustFinishedRef.current = false
        if (!allHaveSaved) {
          setCustomPositions(null)
        }
        setFitNonce((n) => n + 1)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Gagal memuat topologi")
    } finally {
      setLoading(false)
      fetchingRef.current = false
    }
  }, [canView])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (window.innerWidth < 768) setView("table")
      const focusParam = new URLSearchParams(window.location.search).get("focus")
      if (focusParam) {
        const nodeId = focusParam.startsWith("target:")
          ? focusParam
          : `target:${focusParam}`
        setSelectedType("node")
        setSelectedId(nodeId)
        setFocusNodeId(nodeId)
        setPendingFocusId(nodeId)
      }
      void load()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  // Poll scan progress while a scan is active, then reload the graph once done.
  useEffect(() => {
    if (!canView || !scanStatus.running) return
    const timer = window.setInterval(() => {
      void fetchTopologyScanStatus()
        .then((next) => {
          setScanStatus(next)
          if (!next.running) {
            scanJustFinishedRef.current = true
            void load()
          }
        })
        .catch(() => {})
    }, 1500)
    return () => window.clearInterval(timer)
  }, [canView, load, scanStatus.running])

  // Quiet background refresh for live metrics/status overlay.
  useEffect(() => {
    if (!canView) return
    const timer = window.setInterval(() => {
      if (!draggingRef.current && !monitorModalOpen && !scanStatus.running) {
        void load()
      }
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [canView, load, monitorModalOpen, scanStatus.running])

  const handleScan = useCallback(
    async (targetId?: string) => {
      setError("")
      try {
        const res = await triggerTopologyScan(targetId)
        setScanStatus(res.status)
        if (res.already_running) {
          flashMsg("Scan masih berjalan")
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Gagal memulai scan")
      }
    },
    [flashMsg]
  )

  const persistPositions = useCallback(
    async (next: Record<string, TopologyNodePosition>, label: string) => {
      try {
        await saveTopologyLayout(next)
        flashMsg(label)
      } catch {
        flashMsg("Gagal simpan posisi")
      }
    },
    [flashMsg]
  )

  const handleNodeDragStart = useCallback(() => {
    draggingRef.current = true
    setCustomPositions((prev) => prev ?? { ...effectivePositionsRef.current })
  }, [])

  const handleNodePositionChange = useCallback(
    (nodeId: string, pos: TopologyNodePosition) => {
      setCustomPositions((prev) => ({
        ...(prev ?? effectivePositionsRef.current),
        [nodeId]: pos,
      }))
    },
    []
  )

  const handleNodeDragStop = useCallback(
    (nodeId: string, pos: TopologyNodePosition) => {
      draggingRef.current = false
      const base = customPositionsRef.current ?? effectivePositionsRef.current
      const next = { ...base, [nodeId]: pos }
      setCustomPositions(next)
      void persistPositions(next, "Posisi tersimpan")
    },
    [persistPositions]
  )

  const handleChangeDirection = useCallback((nextDir: LayoutDirection) => {
    setDirection(nextDir)
    setCustomPositions(null)
    setFitNonce((n) => n + 1)
  }, [])

  const handleAddMonitor = useCallback((node: TopologyNode) => {
    setMonitorPrefill(unmanagedPrefill(node))
    setMonitorModalOpen(true)
  }, [])

  const allNodes = useMemo(() => graph?.nodes ?? [], [graph])
  const allEdges = useMemo(() => graph?.edges ?? [], [graph])

  const allNodesById = useMemo(() => {
    const map = new Map<string, TopologyNode>()
    for (const node of allNodes) map.set(node.id, node)
    return map
  }, [allNodes])

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allNodes.filter((node) => {
      if (!showUnmanaged && node.kind === "unmanaged") return false
      if (!q) return true
      const hitNode =
        node.name.toLowerCase().includes(q) ||
        (node.host ?? "").toLowerCase().includes(q) ||
        (node.mac ?? "").toLowerCase().includes(q) ||
        (node.platform ?? "").toLowerCase().includes(q)
      if (hitNode) return true
      return allEdges.some(
        (edge) =>
          (edge.source_node_id === node.id ||
            edge.target_node_id === node.id) &&
          ((edge.source_if_name ?? "").toLowerCase().includes(q) ||
            (edge.target_if_name ?? "").toLowerCase().includes(q))
      )
    })
  }, [allEdges, allNodes, search, showUnmanaged])

  const filteredEdges = useMemo(() => {
    const vis = new Set(filteredNodes.map((n) => n.id))
    return allEdges.filter((edge) => {
      if (!vis.has(edge.source_node_id) || !vis.has(edge.target_node_id)) {
        return false
      }
      if (!showStale && edge.state === "stale") return false
      if (protocol !== "all" && edge.protocol !== protocol) return false
      return true
    })
  }, [allEdges, filteredNodes, protocol, showStale])

  const canvasBaseEdges = useMemo(
    () => dedupeVisualEdges(filteredEdges),
    [filteredEdges]
  )

  const baseLayout = useMemo(
    () => computeTreeLayout(filteredNodes, canvasBaseEdges, direction),
    [canvasBaseEdges, direction, filteredNodes]
  )

  const hiddenLeafIds = useMemo(() => {
    const hidden = new Set<string>()
    for (const parentId of collapsedParents) {
      const leaves = baseLayout.leafChildrenByParent[parentId]
      if (!leaves || leaves.length < 2) continue
      for (const leafId of leaves) hidden.add(leafId)
    }
    return hidden
  }, [baseLayout.leafChildrenByParent, collapsedParents])

  const visibleNodes = useMemo(
    () =>
      hiddenLeafIds.size === 0
        ? filteredNodes
        : filteredNodes.filter((n) => !hiddenLeafIds.has(n.id)),
    [filteredNodes, hiddenLeafIds]
  )

  const visibleEdges = useMemo(
    () =>
      hiddenLeafIds.size === 0
        ? canvasBaseEdges
        : canvasBaseEdges.filter(
            (e) =>
              !hiddenLeafIds.has(e.source_node_id) &&
              !hiddenLeafIds.has(e.target_node_id)
          ),
    [canvasBaseEdges, hiddenLeafIds]
  )

  const activeLayout = useMemo(
    () =>
      hiddenLeafIds.size === 0
        ? baseLayout
        : computeTreeLayout(visibleNodes, visibleEdges, direction),
    [baseLayout, direction, hiddenLeafIds.size, visibleEdges, visibleNodes]
  )

  const usingCustomPositions = useMemo(() => {
    if (!customPositions || visibleNodes.length === 0) return false
    return visibleNodes.every((node) => Boolean(customPositions[node.id]))
  }, [customPositions, visibleNodes])

  const effectivePositions = useMemo(
    () =>
      usingCustomPositions && customPositions
        ? customPositions
        : activeLayout.positions,
    [activeLayout.positions, customPositions, usingCustomPositions]
  )

  const effectiveEdgeHints = useMemo(
    () => (usingCustomPositions ? {} : activeLayout.edgeHints),
    [activeLayout.edgeHints, usingCustomPositions]
  )

  useEffect(() => {
    effectivePositionsRef.current = effectivePositions
  }, [effectivePositions])

  const handleToggleLeaves = useCallback(
    (parentId: string) => {
      const isCollapsing = !collapsedParents.has(parentId)
      if (isCollapsing) {
        const leafSet = new Set(baseLayout.leafChildrenByParent[parentId] ?? [])
        if (selectedType === "node" && selectedId && leafSet.has(selectedId)) {
          setSelectedType(null)
          setSelectedId(null)
        } else if (selectedType === "edge" && selectedId) {
          const edge = allEdges.find((e) => e.id === selectedId)
          if (
            edge &&
            (leafSet.has(edge.source_node_id) ||
              leafSet.has(edge.target_node_id))
          ) {
            setSelectedType(null)
            setSelectedId(null)
          }
        }
      }
      setCollapsedParents((prev) => {
        const next = new Set(prev)
        if (next.has(parentId)) {
          next.delete(parentId)
        } else {
          next.add(parentId)
        }
        return next
      })
      setCustomPositions(null)
      setFitNonce((n) => n + 1)
    },
    [
      allEdges,
      baseLayout.leafChildrenByParent,
      collapsedParents,
      selectedId,
      selectedType,
    ]
  )

  const handleAutoLayout = useCallback(() => {
    if (!graph) return
    const fresh = computeTreeLayout(visibleNodes, visibleEdges, direction)
    setCustomPositions(null)
    setFitNonce((n) => n + 1)
    void persistPositions(fresh.positions, "Auto layout tersimpan")
  }, [direction, graph, persistPositions, visibleEdges, visibleNodes])

  const handleResetLayout = useCallback(async () => {
    if (!graph) return
    try {
      await resetTopologyLayout()
      setCustomPositions(null)
      setCollapsedParents(new Set())
      setFocusNodeId(null)
      setSelectedType(null)
      setSelectedId(null)
      setFitNonce((n) => n + 1)
      flashMsg("Posisi direset")
    } catch {
      flashMsg("Gagal reset posisi")
    }
  }, [flashMsg, graph])

  if (session && !canView) {
    return (
      <PageLayout>
        <div className="border-2 border-border bg-card p-8 text-center text-sm text-muted-foreground shadow-brutal">
          Hanya manager dan superadmin yang dapat mengakses topologi jaringan.
        </div>
      </PageLayout>
    )
  }

  const stats = graph?.stats
  const scanPct =
    scanStatus.total > 0
      ? Math.round((scanStatus.scanned / scanStatus.total) * 100)
      : 0

  return (
    <>
      <PageLayout
        contentClassName="w-full max-w-none space-y-0"
        mainClassName="px-3 py-3 sm:px-4"
      >
        <div className="overflow-hidden border-2 border-border bg-card shadow-brutal">
          {/* Single compact control bar — zero redundant KPI cards */}
          <div className="flex flex-wrap items-center gap-2 border-b-2 border-border bg-card px-3 py-2">
            <span className="border-2 border-border bg-background px-2 py-1 font-mono text-[10.5px] font-bold whitespace-nowrap">
              {stats?.managed_nodes ?? 0} termonitor ·{" "}
              <span className="text-destructive">
                {stats?.down_nodes ?? 0} down
              </span>{" "}
              ·{" "}
              <span className="text-info">
                {stats?.unmanaged_nodes ?? 0} baru
              </span>{" "}
              · {stats?.total_links ?? 0} link
            </span>

            <div className="relative min-w-[165px] flex-1 max-w-[230px]">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                aria-label="Cari device, IP, atau interface"
                className="h-8 pl-8 font-mono text-xs"
                onChange={(ev) => setSearch(ev.target.value)}
                placeholder="Cari device, IP, port…"
                value={search}
              />
            </div>

            <Select
              items={protocolItems}
              onValueChange={(val) => setProtocol(val ?? "all")}
              value={protocol}
            >
              <SelectTrigger
                aria-label="Filter protokol"
                className="h-8 w-[148px] text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Protokol: Semua</SelectItem>
                <SelectItem value="lldp">LLDP</SelectItem>
                <SelectItem value="mikrotik">MikroTik</SelectItem>
                <SelectItem value="cdp">CDP</SelectItem>
              </SelectContent>
            </Select>

            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 border-2 border-border bg-muted px-2 font-mono text-[10.5px] font-bold select-none">
              <input
                checked={showUnmanaged}
                className="accent-primary"
                onChange={(ev) => setShowUnmanaged(ev.target.checked)}
                type="checkbox"
              />
              Unmanaged
            </label>

            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 border-2 border-border bg-muted px-2 font-mono text-[10.5px] font-bold select-none">
              <input
                checked={showStale}
                className="accent-primary"
                onChange={(ev) => setShowStale(ev.target.checked)}
                type="checkbox"
              />
              Stale
            </label>

            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 border-2 border-border bg-muted px-2 font-mono text-[10.5px] font-bold select-none">
              <input
                checked={showTraffic}
                className="accent-primary"
                onChange={(ev) => setShowTraffic(ev.target.checked)}
                type="checkbox"
              />
              Traffic
            </label>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <div
                aria-label="Mode tampilan"
                className="inline-flex border-2 border-border"
                role="tablist"
              >
                <button
                  aria-selected={view === "map"}
                  className={cn(
                    "h-7 px-3 font-mono text-[10.5px] font-extrabold uppercase transition-colors",
                    view === "map"
                      ? "bg-primary text-primary-foreground"
                      : "bg-background text-foreground hover:bg-muted"
                  )}
                  onClick={() => setView("map")}
                  role="tab"
                  type="button"
                >
                  Peta
                </button>
                <button
                  aria-selected={view === "table"}
                  className={cn(
                    "h-7 border-l-2 border-border px-3 font-mono text-[10.5px] font-extrabold uppercase transition-colors",
                    view === "table"
                      ? "bg-primary text-primary-foreground"
                      : "bg-background text-foreground hover:bg-muted"
                  )}
                  onClick={() => setView("table")}
                  role="tab"
                  type="button"
                >
                  Tabel
                </button>
              </div>

              <Button
                disabled={scanStatus.running}
                onClick={() => void handleScan()}
                size="sm"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={cn("size-3.5", scanStatus.running && "animate-spin")}
                />
                {scanStatus.running ? "Memindai…" : "Scan Topologi"}
              </Button>
            </div>
          </div>

          {scanStatus.running ? (
            <div
              aria-live="polite"
              className="flex items-center gap-3 border-b-2 border-border bg-tone-yellow px-3 py-1.5 font-mono text-[10.5px] font-bold text-tone-ink"
              role="status"
            >
              <span>
                Memindai neighbor SNMP… {scanStatus.scanned}/{scanStatus.total}
              </span>
              <div className="h-2.5 flex-1 overflow-hidden border-2 border-tone-ink bg-background/40">
                <div
                  className="h-full bg-tone-ink transition-[width] duration-200"
                  style={{ width: `${scanPct}%` }}
                />
              </div>
              <span>{scanPct}%</span>
            </div>
          ) : null}

          {error ? (
            <div className="border-b-2 border-border p-3">
              <Alert variant="destructive">{error}</Alert>
            </div>
          ) : null}

          {loading && !graph ? (
            <div className="flex h-[calc(100svh-148px)] min-h-[460px] items-center justify-center">
              <LoadingState label="Memuat topologi…" />
            </div>
          ) : view === "map" ? (
            <TopologyCanvas
              allEdges={allEdges}
              allNodesById={allNodesById}
              collapsedParents={collapsedParents}
              direction={direction}
              edgeHints={effectiveEdgeHints}
              edges={visibleEdges}
              fitNonce={fitNonce}
              focusNodeId={focusNodeId}
              layoutSavedMsg={layoutSavedMsg}
              leafChildrenByParent={baseLayout.leafChildrenByParent}
              nodes={visibleNodes}
              onAddMonitor={handleAddMonitor}
              onAutoLayout={handleAutoLayout}
              onChangeDirection={handleChangeDirection}
              onClearPendingFocus={() => setPendingFocusId(null)}
              onClearSelection={() => {
                setSelectedType(null)
                setSelectedId(null)
              }}
              onNodeDragStart={handleNodeDragStart}
              onNodeDragStop={handleNodeDragStop}
              onNodePositionChange={handleNodePositionChange}
              onResetLayout={() => void handleResetLayout()}
              onScanAll={() => void handleScan()}
              onScanTarget={(tid) => void handleScan(tid)}
              onSelectEdge={(edgeId) => {
                setSelectedType("edge")
                setSelectedId(edgeId)
              }}
              onSelectNode={(nodeId) => {
                setSelectedType("node")
                setSelectedId(nodeId)
              }}
              onToggleFocus={(nodeId) =>
                setFocusNodeId((prev) => (prev === nodeId ? null : nodeId))
              }
              onToggleLabels={() => setShowLabels((prev) => !prev)}
              onToggleLeaves={handleToggleLeaves}
              pendingFocusId={pendingFocusId}
              positions={effectivePositions}
              scanning={scanStatus.running}
              selectedId={selectedId}
              selectedType={selectedType}
              showLabels={showLabels}
              showTraffic={showTraffic}
            />
          ) : (
            <TopologyTable
              edges={filteredEdges}
              nodesById={allNodesById}
              onAddMonitor={handleAddMonitor}
              onSelectEdge={(edgeId) => {
                setSelectedType("edge")
                setSelectedId(edgeId)
                const edge = allEdges.find((e) => e.id === edgeId)
                if (edge) setPendingFocusId(edge.source_node_id)
                setView("map")
              }}
            />
          )}
        </div>
      </PageLayout>

      <DeviceFormDialog
        device={null}
        onOpenChange={(open) => {
          setMonitorModalOpen(open)
          if (!open) setMonitorPrefill(null)
        }}
        onSaved={() => {
          void load()
          void handleScan()
        }}
        open={monitorModalOpen}
        prefill={monitorPrefill}
      />
    </>
  )
}
