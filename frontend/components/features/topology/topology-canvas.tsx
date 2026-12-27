"use client"

import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  type EdgeTypes,
  NodeChangeset,
  type NodeTypes,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import {
  ArrowDown,
  ArrowRight,
  LayoutGrid,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Tag,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type {
  TopologyEdge,
  TopologyNode,
  TopologyNodePosition,
} from "@/lib/api"
import { cn } from "@/lib/utils"
import { DeviceNode, type TopologyFlowNode } from "./device-node"
import { TopologyEdgeLine, type TopologyFlowEdge } from "./topology-edge"
import { TopologyInspector } from "./topology-inspector"
import {
  TOPOLOGY_NODE_HEIGHT,
  TOPOLOGY_NODE_WIDTH,
  type EdgeRouteHint,
  type LayoutDirection,
} from "./topology-layout"
import {
  buildEdgeSlotMeta,
  buildParallelMeta,
  type L2TransitInfo,
} from "./topology-utils"

const nodeTypes: NodeTypes = {
  device: DeviceNode,
}

const edgeTypes: EdgeTypes = {
  topology: TopologyEdgeLine,
}

type Props = {
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  allNodesById: Map<string, TopologyNode>
  allEdges: TopologyEdge[]
  transitMap?: Map<string, L2TransitInfo>
  highlightedTransitIds?: Set<string>
  positions: Record<string, TopologyNodePosition>
  edgeHints: Record<string, EdgeRouteHint>
  leafChildrenByParent: Record<string, string[]>
  collapsedParents: Set<string>
  direction: LayoutDirection
  showLabels: boolean
  fitNonce: number
  selectedType: "node" | "edge" | null
  selectedId: string | null
  focusNodeId: string | null
  showTraffic: boolean
  scanning: boolean
  layoutSavedMsg: string
  pendingFocusId: string | null
  onClearPendingFocus: () => void
  onSelectNode: (nodeId: string) => void
  onSelectEdge: (edgeId: string) => void
  onClearSelection: () => void
  onToggleFocus: (nodeId: string) => void
  onToggleLeaves: (nodeId: string) => void
  onChangeDirection: (direction: LayoutDirection) => void
  onToggleLabels: () => void
  onScanTarget: (targetId: string) => void
  onScanAll: () => void
  onAddMonitor: (node: TopologyNode) => void
  onRevealTransit?: (hopIds: string[]) => void
  onNodeDragStart: () => void
  onNodeDragStop: (nodeId: string, pos: TopologyNodePosition) => void
  onAutoLayout: () => void
  onResetLayout: () => void
}

function TopologyCanvasInner({
  nodes,
  edges,
  allNodesById,
  allEdges,
  transitMap,
  highlightedTransitIds,
  positions,
  edgeHints,
  leafChildrenByParent,
  collapsedParents,
  direction,
  showLabels,
  fitNonce,
  selectedType,
  selectedId,
  focusNodeId,
  showTraffic,
  scanning,
  layoutSavedMsg,
  pendingFocusId,
  onClearPendingFocus,
  onSelectNode,
  onSelectEdge,
  onClearSelection,
  onToggleFocus,
  onToggleLeaves,
  onChangeDirection,
  onToggleLabels,
  onScanTarget,
  onScanAll,
  onAddMonitor,
  onRevealTransit,
  onNodeDragStart,
  onNodeDragStop,
  onAutoLayout,
  onResetLayout,
}: Props) {
  const { zoomIn, zoomOut, fitView, setCenter } = useReactFlow()
  const lastFitNonceRef = useRef(-1)
  const nodesInitialized = useNodesInitialized()

  const focusNeighbors = useMemo(() => {
    if (!focusNodeId) return null
    const set = new Set<string>([focusNodeId])
    for (const edge of allEdges) {
      if (edge.source_node_id === focusNodeId) set.add(edge.target_node_id)
      if (edge.target_node_id === focusNodeId) set.add(edge.source_node_id)
    }
    return set
  }, [allEdges, focusNodeId])

  const selectedAdjacentNodes = useMemo(() => {
    const set = new Set<string>()
    if (!selectedId) return set
    if (selectedType === "node") {
      for (const edge of edges) {
        if (edge.source_node_id === selectedId) set.add(edge.target_node_id)
        if (edge.target_node_id === selectedId) set.add(edge.source_node_id)
      }
    } else if (selectedType === "edge") {
      const edge = edges.find((e) => e.id === selectedId)
      if (edge) {
        set.add(edge.source_node_id)
        set.add(edge.target_node_id)
      }
    }
    return set
  }, [edges, selectedId, selectedType])

  const parallelMeta = useMemo(() => buildParallelMeta(edges), [edges])
  const slotMeta = useMemo(
    () => buildEdgeSlotMeta(edges, positions, direction, edgeHints),
    [direction, edgeHints, edges, positions]
  )
  const linkCountByNode = useMemo(() => {
    const counts = new Map<string, number>()
    for (const edge of edges) {
      counts.set(
        edge.source_node_id,
        (counts.get(edge.source_node_id) ?? 0) + 1
      )
      counts.set(
        edge.target_node_id,
        (counts.get(edge.target_node_id) ?? 0) + 1
      )
    }
    return counts
  }, [edges])

  const computedNodes: TopologyFlowNode[] = useMemo(
    () =>
      nodes.map((node) => ({
        id: node.id,
        type: "device" as const,
        position: positions[node.id] ?? { x: 0, y: 0 },
        draggable: true,
        selectable: true,
        data: {
          node,
          selected: selectedType === "node" && selectedId === node.id,
          highlighted: selectedAdjacentNodes.has(node.id),
          transitHighlighted: highlightedTransitIds?.has(node.id) ?? false,
          dimmed: focusNeighbors !== null && !focusNeighbors.has(node.id),
          direction,
          leafCount: leafChildrenByParent[node.id]?.length ?? 0,
          leavesCollapsed: collapsedParents.has(node.id),
          linkCount: linkCountByNode.get(node.id) ?? 0,
          onToggleLeaves,
        },
      })),
    [
      collapsedParents,
      direction,
      focusNeighbors,
      highlightedTransitIds,
      leafChildrenByParent,
      linkCountByNode,
      nodes,
      onToggleLeaves,
      positions,
      selectedAdjacentNodes,
      selectedId,
      selectedType,
    ]
  )

  const flowEdges: TopologyFlowEdge[] = useMemo(
    () =>
      edges.map((edge) => {
        const meta = parallelMeta.get(edge.id) ?? { index: 0, total: 1 }
        const slot = slotMeta.get(edge.id) ?? {
          inSlotIndex: 0,
          inSlotTotal: 1,
        }
        const selected = selectedType === "edge" && selectedId === edge.id
        const highlighted =
          selectedType === "node" &&
          selectedId !== null &&
          (edge.source_node_id === selectedId ||
            edge.target_node_id === selectedId)
        const dimmed =
          focusNodeId !== null &&
          edge.source_node_id !== focusNodeId &&
          edge.target_node_id !== focusNodeId
        return {
          id: edge.id,
          type: "topology" as const,
          source: edge.source_node_id,
          target: edge.target_node_id,
          sourceHandle: "src",
          targetHandle: "dst",
          zIndex: selected ? 30 : highlighted ? 20 : 0,
          data: {
            edge,
            direction,
            hint: edgeHints[edge.id],
            parallelIndex: meta.index,
            parallelTotal: meta.total,
            inSlotIndex: slot.inSlotIndex,
            inSlotTotal: slot.inSlotTotal,
            showLabels,
            showTraffic,
            selected,
            highlighted,
            dimmed,
            srcName: allNodesById.get(edge.source_node_id)?.name ?? edge.source_node_id,
            dstName: allNodesById.get(edge.target_node_id)?.name ?? edge.target_node_id,
            transit: transitMap?.get(edge.id),
            onSelect: onSelectEdge,
          },
        }
      }),
    [
      allNodesById,
      direction,
      edgeHints,
      edges,
      focusNodeId,
      onSelectEdge,
      parallelMeta,
      selectedId,
      selectedType,
      showLabels,
      showTraffic,
      slotMeta,
      transitMap,
    ]
  )

  // React Flow needs the measured size of each node to live in the controlled
  // nodes array. Rebuilding nodes from props without it makes every node
  // invisible until it is re-measured, which shows up as flicker while dragging.
  const [flowNodes, setFlowNodes] = useState<TopologyFlowNode[]>(computedNodes)
  const [syncedNodes, setSyncedNodes] = useState(computedNodes)

  if (syncedNodes !== computedNodes) {
    setSyncedNodes(computedNodes)
    const prevById = new Map(flowNodes.map((n) => [n.id, n]))
    setFlowNodes(
      computedNodes.map((next) => {
        const old = prevById.get(next.id)
        if (!old) return next
        return {
          ...next,
          measured: old.measured,
          width: old.width,
          height: old.height,
          position: old.dragging ? old.position : next.position,
        }
      })
    )
  }

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<TopologyFlowNode>) => {
      const layoutChanges = changes
        .toArray()
        .filter(
          (change) => change.type === "position" || change.type === "dimensions"
        )
      if (layoutChanges.length === 0) return
      const subset = new NodeChangeset<TopologyFlowNode>(layoutChanges)
      setFlowNodes((prev) => subset.applyTo(prev))
    },
    []
  )

  useEffect(() => {
    if (nodes.length === 0) return
    if (lastFitNonceRef.current === fitNonce) return
    // fitView needs measured node sizes; fitting earlier (e.g. right after a
    // refresh) frames the wrong bounds and leaves the map stuck in a corner.
    if (!nodesInitialized) return
    const timer = window.setTimeout(() => {
      lastFitNonceRef.current = fitNonce
      void fitView({ padding: 0.14, duration: 240, maxZoom: 1.15 })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [fitNonce, fitView, nodes.length, nodesInitialized])

  useEffect(() => {
    if (!pendingFocusId) return
    const pos = positions[pendingFocusId]
    if (!pos) return
    const timer = window.setTimeout(() => {
      void setCenter(
        pos.x + TOPOLOGY_NODE_WIDTH / 2,
        pos.y + TOPOLOGY_NODE_HEIGHT / 2,
        { zoom: 1.05, duration: 260 }
      )
      onClearPendingFocus()
    }, 80)
    return () => window.clearTimeout(timer)
  }, [onClearPendingFocus, pendingFocusId, positions, setCenter])

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClearSelection()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClearSelection])

  const selectedNode =
    selectedType === "node" && selectedId
      ? (allNodesById.get(selectedId) ?? null)
      : null
  const selectedEdge =
    selectedType === "edge" && selectedId
      ? (allEdges.find((e) => e.id === selectedId) ?? null)
      : null

  return (
    <div className="relative h-[calc(100svh-148px)] min-h-[540px] w-full overflow-hidden bg-background">
      {nodes.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center p-8 text-center">
          <p className="font-heading text-xl uppercase tracking-tight">
            Belum ada data topologi
          </p>
          <p className="mt-2 max-w-md font-mono text-xs text-muted-foreground">
            Tambahkan minimal satu device SNMP lalu jalankan scan untuk
            mendeteksi neighbor LLDP, MikroTik MNDP, atau CDP secara otomatis.
          </p>
          <Button
            className="mt-4"
            disabled={scanning}
            onClick={onScanAll}
          >
            Scan Topologi
          </Button>
        </div>
      ) : (
        <ReactFlow<TopologyFlowNode, TopologyFlowEdge>
          edgeTypes={edgeTypes}
          edges={flowEdges}
          fitView
          fitViewOptions={{ padding: 0.14, maxZoom: 1.15 }}
          maxZoom={2.2}
          minZoom={0.15}
          nodeTypes={nodeTypes}
          nodes={flowNodes}
          onNodeClick={(_, node) => onSelectNode(node.id)}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={(_, node) => onNodeDragStop(node.id, node.position)}
          onNodesChange={handleNodesChange}
          onPaneClick={onClearSelection}
          proOptions={{ hideAttribution: true }}
          style={{ backgroundColor: "transparent" }}
        >
          <Background
            color="color-mix(in oklab, var(--ink) 18%, transparent)"
            gap={20}
            size={1.2}
            variant={BackgroundVariant.Dots}
          />
        </ReactFlow>
      )}

      <TopologyInspector
        edges={allEdges}
        focusNodeId={focusNodeId}
        nodesById={allNodesById}
        onAddMonitor={onAddMonitor}
        onClose={onClearSelection}
        onRevealTransit={onRevealTransit}
        onScanTarget={onScanTarget}
        onSelectEdge={onSelectEdge}
        onSelectNode={onSelectNode}
        onToggleFocus={onToggleFocus}
        scanning={scanning}
        selectedEdge={selectedEdge}
        selectedNode={selectedNode}
        transitMap={transitMap}
      />

      <div className="pointer-events-auto absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-1.5">
        <Button
          aria-label="Perbesar peta"
          onClick={() => void zoomIn({ duration: 150 })}
          size="sm"
          variant="outline"
        >
          <Plus aria-hidden="true" className="size-3.5" />
        </Button>
        <Button
          aria-label="Perkecil peta"
          onClick={() => void zoomOut({ duration: 150 })}
          size="sm"
          variant="outline"
        >
          <Minus aria-hidden="true" className="size-3.5" />
        </Button>
        <Button
          onClick={() =>
            void fitView({ padding: 0.14, duration: 240, maxZoom: 1.15 })
          }
          size="sm"
          variant="outline"
        >
          <Maximize2 aria-hidden="true" className="size-3.5" />
          Fit
        </Button>

        <div
          aria-label="Arah tree"
          className="inline-flex border-2 border-border shadow-brutal-sm"
          role="group"
        >
          <button
            aria-pressed={direction === "TB"}
            className={cn(
              "inline-flex h-8 items-center gap-1 px-2 font-mono text-[10.5px] font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              direction === "TB"
                ? "bg-primary text-primary-foreground"
                : "bg-card text-foreground hover:bg-muted"
            )}
            onClick={() => onChangeDirection("TB")}
            type="button"
          >
            <ArrowDown aria-hidden="true" className="size-3.5" />
            Vertikal
          </button>
          <button
            aria-pressed={direction === "LR"}
            className={cn(
              "inline-flex h-8 items-center gap-1 border-l-2 border-border px-2 font-mono text-[10.5px] font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              direction === "LR"
                ? "bg-primary text-primary-foreground"
                : "bg-card text-foreground hover:bg-muted"
            )}
            onClick={() => onChangeDirection("LR")}
            type="button"
          >
            <ArrowRight aria-hidden="true" className="size-3.5" />
            Horizontal
          </button>
        </div>

        <Button
          aria-pressed={showLabels}
          onClick={onToggleLabels}
          size="sm"
          variant={showLabels ? "default" : "outline"}
        >
          <Tag aria-hidden="true" className="size-3.5" />
          Label
        </Button>

        <Button onClick={onAutoLayout} size="sm" variant="outline">
          <LayoutGrid aria-hidden="true" className="size-3.5" />
          Auto Layout
        </Button>
        <Button onClick={onResetLayout} size="sm" variant="outline">
          <RotateCcw aria-hidden="true" className="size-3.5" />
          Reset
        </Button>
        {layoutSavedMsg ? (
          <span className="border-2 border-border bg-card px-2 py-1 font-mono text-[10px] font-bold text-foreground shadow-brutal-sm">
            {layoutSavedMsg}
          </span>
        ) : null}
      </div>

      <div className="pointer-events-none absolute right-3 bottom-3 z-20 hidden border-2 border-border bg-card px-2 py-1 font-mono text-[10px] font-bold text-muted-foreground sm:block">
        — 2-arah · ╌ L2/1-arah · ··· Down/Stale · klik untuk detail
      </div>
    </div>
  )
}

export function TopologyCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <TopologyCanvasInner {...props} />
    </ReactFlowProvider>
  )
}
