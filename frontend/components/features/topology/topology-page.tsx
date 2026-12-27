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
import {
  contractUnmanagedBridges,
  dedupeVisualEdges,
  unmanagedPrefill,
  type L2TransitInfo,
} from "./topology-utils"

const protocolItems = {
  all: "Protokol: Semua",
  lldp: "LLDP",
  mikrotik: "MikroTik",
  cdp: "CDP",
}

const LAYOUT_PREFS_KEY = "zentmonitor.topology.layout"

function readLayoutPrefs(): {
  direction: LayoutDirection
  collapsed: string[]
} | null {
  try {
    const raw = window.localStorage.getItem(LAYOUT_PREFS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as {
      direction?: unknown
      collapsed?: unknown
    }
    const dir: LayoutDirection = parsed.direction === "LR" ? "LR" : "TB"
    const collapsed = Array.isArray(parsed.collapsed)
      ? parsed.collapsed.filter((v): v is string => typeof v === "string")
      : []
    return { direction: dir, collapsed }
  } catch {
    return null
  }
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
  const [showUnmanaged, setShowUnmanaged] = useState(false)
  const [highlightedTransitIds, setHighlightedTransitIds] = useState<Set<string>>(
    () => new Set()
  )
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
  const prefsReadyRef = useRef(false)
  const savedPositionsRef = useRef<Record<string, TopologyNodePosition>>({})
  const graphNodeIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    customPositionsRef.current = customPositions
  }, [customPositions])

  useEffect(() => {
    if (!prefsReadyRef.current) return
    try {
      window.localStorage.setItem(
        LAYOUT_PREFS_KEY,
        JSON.stringify({ direction, collapsed: [...collapsedParents] })
      )
    } catch {}
  }, [direction, collapsedParents])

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
      let anySaved = false
      for (const node of next.nodes) {
        if (node.position) {
          savedPos[node.id] = node.position
          anySaved = true
        }
      }
      savedPositionsRef.current = savedPos
      graphNodeIdsRef.current = new Set(next.nodes.map((n) => n.id))
      const hasSavedLayout = anySaved && Boolean(next.layout_updated_at)

      if (!initialLoadedRef.current) {
        initialLoadedRef.current = true
        // Saved positions are applied per node; nodes without one (new or
        // hidden when saved) fall back to the computed layout.
        setCustomPositions(hasSavedLayout ? savedPos : null)
        setFitNonce((n) => n + 1)
      } else if (scanJustFinishedRef.current) {
        scanJustFinishedRef.current = false
        // Keep manual positions across a scan; only new nodes get auto-placed.
        if (hasSavedLayout) setCustomPositions(savedPos)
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
      const prefs = readLayoutPrefs()
      if (prefs) {
        setDirection(prefs.direction)
        setCollapsedParents(new Set(prefs.collapsed))
      }
      prefsReadyRef.current = true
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
        // Merge into what the server already holds so nodes that are hidden
        // right now (collapsed/filtered) keep their saved position.
        const ids = graphNodeIdsRef.current
        const merged: Record<string, TopologyNodePosition> = {}
        for (const [id, pos] of Object.entries(savedPositionsRef.current)) {
          if (ids.has(id)) merged[id] = pos
        }
        for (const [id, pos] of Object.entries(next)) {
          if (ids.has(id)) merged[id] = pos
        }
        await saveTopologyLayout(merged)
        savedPositionsRef.current = merged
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

  const candidateEdges = useMemo(
    () =>
      allEdges.filter((edge) => {
        if (!showStale && edge.state === "stale") return false
        if (protocol !== "all" && edge.protocol !== protocol) return false
        return true
      }),
    [allEdges, protocol, showStale]
  )

  const { filteredEdges, transitMap } = useMemo(() => {
    const vis = new Set(filteredNodes.map((n) => n.id))
    if (showUnmanaged) {
      return {
        filteredEdges: candidateEdges.filter(
          (edge) => vis.has(edge.source_node_id) && vis.has(edge.target_node_id)
        ),
        transitMap: new Map<string, L2TransitInfo>(),
      }
    }
    const contracted = contractUnmanagedBridges(allNodes, candidateEdges, vis)
    return {
      filteredEdges: contracted.edges,
      transitMap: contracted.transitMap,
    }
  }, [allNodes, candidateEdges, filteredNodes, showUnmanaged])

  const inspectorEdges = useMemo(
    () => (showUnmanaged ? allEdges : filteredEdges),
    [allEdges, filteredEdges, showUnmanaged]
  )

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
    return visibleNodes.some((node) => Boolean(customPositions[node.id]))
  }, [customPositions, visibleNodes])

  const effectivePositions = useMemo(() => {
    if (!usingCustomPositions || !customPositions) return activeLayout.positions
    const merged: Record<string, TopologyNodePosition> = {
      ...activeLayout.positions,
    }
    for (const node of visibleNodes) {
      const saved = customPositions[node.id]
      if (saved) merged[node.id] = saved
    }
    return merged
  }, [activeLayout.positions, customPositions, usingCustomPositions, visibleNodes])

  // Saved positions that still equal the computed layout (e.g. restored after
  // Auto Layout + refresh) keep the layout's edge routing; hand-moved nodes don't.
  const customMatchesLayout = useMemo(() => {
    if (!usingCustomPositions || !customPositions) return false
    return visibleNodes.every((node) => {
      const saved = customPositions[node.id]
      if (!saved) return true
      const computed = activeLayout.positions[node.id]
      return Boolean(computed) && saved.x === computed.x && saved.y === computed.y
    })
  }, [activeLayout.positions, customPositions, usingCustomPositions, visibleNodes])

  const effectiveEdgeHints = useMemo(
    () =>
      !usingCustomPositions || customMatchesLayout ? activeLayout.edgeHints : {},
    [activeLayout.edgeHints, customMatchesLayout, usingCustomPositions]
  )

  useEffect(() => {
    effectivePositionsRef.current = effectivePositions
  }, [effectivePositions])

  const layoutFor = useCallback(
    (collapsed: Set<string>, dir: LayoutDirection) => {
      const base = computeTreeLayout(filteredNodes, canvasBaseEdges, dir)
      const hidden = new Set<string>()
      for (const parentId of collapsed) {
        const leaves = base.leafChildrenByParent[parentId]
        if (!leaves || leaves.length < 2) continue
        for (const leafId of leaves) hidden.add(leafId)
      }
      if (hidden.size === 0) return base.positions
      return computeTreeLayout(
        filteredNodes.filter((n) => !hidden.has(n.id)),
        canvasBaseEdges.filter(
          (e) => !hidden.has(e.source_node_id) && !hidden.has(e.target_node_id)
        ),
        dir
      ).positions
    },
    [canvasBaseEdges, filteredNodes]
  )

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
      const nextCollapsed = new Set(collapsedParents)
      if (nextCollapsed.has(parentId)) {
        nextCollapsed.delete(parentId)
      } else {
        nextCollapsed.add(parentId)
      }
      setCollapsedParents(nextCollapsed)
      setCustomPositions(null)
      setFitNonce((n) => n + 1)
      // Persist the re-laid-out tree, otherwise a refresh restores the old one.
      void persistPositions(
        layoutFor(nextCollapsed, direction),
        "Layout tersimpan"
      )
    },
    [
      allEdges,
      baseLayout.leafChildrenByParent,
      collapsedParents,
      direction,
      layoutFor,
      persistPositions,
      selectedId,
      selectedType,
    ]
  )

  // The server keeps the last saved positions and restores them on refresh, so
  // a new direction must overwrite them or the old orientation comes back.
  const handleChangeDirection = useCallback(
    (nextDir: LayoutDirection) => {
      setDirection(nextDir)
      setCustomPositions(null)
      setFitNonce((n) => n + 1)
      if (!graph || nextDir === direction) return
      void persistPositions(
        layoutFor(collapsedParents, nextDir),
        "Layout tersimpan"
      )
    },
    [collapsedParents, direction, graph, layoutFor, persistPositions]
  )

  const handleToggleUnmanaged = useCallback(
    (checked: boolean) => {
      setShowUnmanaged(checked)
      if (!checked) {
        setHighlightedTransitIds(new Set())
      } else if (
        selectedType === "edge" &&
        selectedId?.startsWith("l2-transit:")
      ) {
        setSelectedType(null)
        setSelectedId(null)
      }
      setFitNonce((n) => n + 1)
    },
    [selectedId, selectedType]
  )

  const handleRevealTransit = useCallback(
    (hopIds: string[]) => {
      setShowUnmanaged(true)
      setHighlightedTransitIds(new Set(hopIds))
      if (hopIds[0]) {
        setSelectedType("node")
        setSelectedId(hopIds[0])
        setPendingFocusId(hopIds[0])
      }
      setFitNonce((n) => n + 1)
    },
    []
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
      savedPositionsRef.current = {}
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
              · {filteredEdges.length} link
              {(stats?.unmanaged_nodes ?? 0) > 0 ? (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  ({stats?.unmanaged_nodes} unmanaged
                  {showUnmanaged ? "" : " disembunyikan"})
                </span>
              ) : null}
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
                onChange={(ev) => handleToggleUnmanaged(ev.target.checked)}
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
              allEdges={inspectorEdges}
              allNodesById={allNodesById}
              collapsedParents={collapsedParents}
              direction={direction}
              edgeHints={effectiveEdgeHints}
              edges={visibleEdges}
              fitNonce={fitNonce}
              focusNodeId={focusNodeId}
              highlightedTransitIds={highlightedTransitIds}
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
                setHighlightedTransitIds(new Set())
              }}
              onNodeDragStart={handleNodeDragStart}
              onNodeDragStop={handleNodeDragStop}
              onResetLayout={() => void handleResetLayout()}
              onRevealTransit={handleRevealTransit}
              onScanAll={() => void handleScan()}
              onScanTarget={(tid) => void handleScan(tid)}
              onSelectEdge={(edgeId) => {
                setSelectedType("edge")
                setSelectedId(edgeId)
                setHighlightedTransitIds(new Set())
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
              transitMap={transitMap}
            />
          ) : (
            <TopologyTable
              edges={filteredEdges}
              nodesById={allNodesById}
              onAddMonitor={handleAddMonitor}
              onSelectEdge={(edgeId) => {
                setSelectedType("edge")
                setSelectedId(edgeId)
                const edge = inspectorEdges.find((e) => e.id === edgeId)
                if (edge) setPendingFocusId(edge.source_node_id)
                setView("map")
              }}
              transitMap={transitMap}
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
