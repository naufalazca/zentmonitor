"use client"

import {
  BaseEdge,
  EdgeLabelRenderer,
  useInternalNode,
  type Edge,
  type EdgeProps,
} from "@xyflow/react"
import { memo } from "react"
import type { TopologyEdge } from "@/lib/api"
import { cn } from "@/lib/utils"
import {
  COMB_TAP_WIDTH,
  TOPOLOGY_NODE_HEIGHT,
  TOPOLOGY_NODE_WIDTH,
  type EdgeRouteHint,
  type LayoutDirection,
} from "./topology-layout"
import {
  edgeStatusKind,
  formatBps,
  formatEdgeLinkLabel,
  type L2TransitInfo,
} from "./topology-utils"

export type TopologyEdgeData = {
  edge: TopologyEdge
  direction: LayoutDirection
  hint?: EdgeRouteHint
  parallelIndex: number
  parallelTotal: number
  inSlotIndex: number
  inSlotTotal: number
  showLabels: boolean
  showTraffic: boolean
  selected: boolean
  highlighted: boolean
  dimmed: boolean
  srcName: string
  dstName: string
  transit?: L2TransitInfo
  onSelect: (edgeId: string) => void
}

export type TopologyFlowEdge = Edge<TopologyEdgeData, "topology">

type NodeRect = {
  x: number
  y: number
  w: number
  h: number
}

type EdgeGeometry = {
  path: string
  startX: number
  startY: number
  endX: number
  endY: number
  labelX: number
  labelY: number
  firstPort?: string
  secondPort?: string
  firstName: string
  secondName: string
  isComb: boolean
}

function buildTreeEdgeGeometry(
  srcRect: NodeRect,
  dstRect: NodeRect,
  edge: TopologyEdge,
  direction: LayoutDirection,
  hint: EdgeRouteHint | undefined,
  parallelIndex: number,
  parallelTotal: number,
  inSlotIndex: number,
  inSlotTotal: number,
  srcName: string,
  dstName: string
): EdgeGeometry {
  const srcCX = srcRect.x + srcRect.w / 2
  const srcCY = srcRect.y + srcRect.h / 2
  const dstCX = dstRect.x + dstRect.w / 2
  const dstCY = dstRect.y + dstRect.h / 2
  const parallelShift =
    parallelTotal > 1 ? (parallelIndex - (parallelTotal - 1) / 2) * 26 : 0

  // Case 0: High-fanout vertical comb spine for packed leaf blocks.
  if (hint?.mode === "comb" && hint.spineX !== undefined && hint.parentId) {
    const srcIsParent = edge.source_node_id === hint.parentId
    const parentRect = srcIsParent ? srcRect : dstRect
    const childRect = srcIsParent ? dstRect : srcRect
    const parentBottom = parentRect.y + parentRect.h
    if (
      childRect.y > parentBottom - 8 &&
      Math.abs(childRect.x - hint.spineX - COMB_TAP_WIDTH) < 48
    ) {
      const startX = parentRect.x + parentRect.w / 2 + parallelShift
      const startY = parentBottom
      const busY = parentBottom + 28
      const endX = childRect.x
      const endY = childRect.y + childRect.h / 2 + parallelShift
      const path = `M ${startX} ${startY} L ${startX} ${busY} L ${hint.spineX} ${busY} L ${hint.spineX} ${endY} L ${endX} ${endY}`
      return {
        path,
        startX,
        startY,
        endX,
        endY,
        labelX: (hint.spineX + endX) / 2,
        labelY: endY,
        firstPort: srcIsParent ? edge.source_if_name : edge.target_if_name,
        secondPort: srcIsParent ? edge.target_if_name : edge.source_if_name,
        firstName: srcIsParent ? srcName : dstName,
        secondName: srcIsParent ? dstName : srcName,
        isComb: true,
      }
    }
  }

  // Case 1: Same-rank peer edge connects side-to-side (TB) or top-to-bottom (LR).
  if (
    direction === "TB" &&
    Math.abs(srcCY - dstCY) < Math.max(srcRect.h, dstRect.h) * 0.75
  ) {
    const srcIsLeft = srcCX <= dstCX
    const left = srcIsLeft ? srcRect : dstRect
    const right = srcIsLeft ? dstRect : srcRect
    const startX = left.x + left.w
    const startY = left.y + left.h / 2 + parallelShift
    const endX = right.x
    const endY = right.y + right.h / 2 + parallelShift
    const midX = (startX + endX) / 2
    const path = `M ${startX} ${startY} L ${midX} ${startY} L ${midX} ${endY} L ${endX} ${endY}`
    const labelOffsetY =
      parallelTotal > 1 ? (parallelIndex - (parallelTotal - 1) / 2) * 26 : 0
    return {
      path,
      startX,
      startY,
      endX,
      endY,
      labelX: midX,
      labelY: (startY + endY) / 2 + labelOffsetY,
      firstPort: srcIsLeft ? edge.source_if_name : edge.target_if_name,
      secondPort: srcIsLeft ? edge.target_if_name : edge.source_if_name,
      firstName: srcIsLeft ? srcName : dstName,
      secondName: srcIsLeft ? dstName : srcName,
      isComb: false,
    }
  }

  if (
    direction === "LR" &&
    Math.abs(srcCX - dstCX) < Math.max(srcRect.w, dstRect.w) * 0.75
  ) {
    const srcIsTop = srcCY <= dstCY
    const top = srcIsTop ? srcRect : dstRect
    const bot = srcIsTop ? dstRect : srcRect
    const startX = top.x + top.w / 2 + parallelShift
    const startY = top.y + top.h
    const endX = bot.x + bot.w / 2 + parallelShift
    const endY = bot.y
    const midY = (startY + endY) / 2
    const path = `M ${startX} ${startY} L ${startX} ${midY} L ${endX} ${midY} L ${endX} ${endY}`
    const labelOffsetY =
      parallelTotal > 1 ? (parallelIndex % 2 === 0 ? -15 : 15) : 0
    return {
      path,
      startX,
      startY,
      endX,
      endY,
      labelX: (startX + endX) / 2,
      labelY: midY + labelOffsetY,
      firstPort: srcIsTop ? edge.source_if_name : edge.target_if_name,
      secondPort: srcIsTop ? edge.target_if_name : edge.source_if_name,
      firstName: srcIsTop ? srcName : dstName,
      secondName: srcIsTop ? dstName : srcName,
      isComb: false,
    }
  }

  // Case 2: Vertical TB tree branch with dedicated child-stem label.
  if (direction === "TB") {
    const srcIsTop = srcCY <= dstCY
    const top = srcIsTop ? srcRect : dstRect
    const bot = srcIsTop ? dstRect : srcRect
    const inSpread =
      inSlotTotal > 1 ? Math.min(34, (bot.w * 0.62) / (inSlotTotal - 1)) : 0
    const inOffset =
      inSlotTotal > 1 ? (inSlotIndex - (inSlotTotal - 1) / 2) * inSpread : 0
    const startX = top.x + top.w / 2 + parallelShift
    const startY = top.y + top.h
    const endX = bot.x + bot.w / 2 + (inSlotTotal > 1 ? inOffset : parallelShift)
    const endY = bot.y
    const gapY = Math.max(40, endY - startY)
    const busY =
      startY +
      Math.min(34, gapY * 0.3) +
      (inSlotTotal > 1 ? (inSlotIndex % 2) * 8 : 0)
    const path = `M ${startX} ${startY} L ${startX} ${busY} L ${endX} ${busY} L ${endX} ${endY}`
    const stemHeight = endY - busY
    const baseLabelY = endY - Math.min(52, stemHeight * 0.5)
    const labelY =
      baseLabelY + (inSlotTotal > 1 ? (inSlotIndex % 2 === 0 ? 14 : -16) : 0)
    return {
      path,
      startX,
      startY,
      endX,
      endY,
      labelX: endX,
      labelY,
      firstPort: srcIsTop ? edge.source_if_name : edge.target_if_name,
      secondPort: srcIsTop ? edge.target_if_name : edge.source_if_name,
      firstName: srcIsTop ? srcName : dstName,
      secondName: srcIsTop ? dstName : srcName,
      isComb: false,
    }
  }

  // Case 3: Horizontal LR tree branch.
  const srcIsLeft = srcCX <= dstCX
  const left = srcIsLeft ? srcRect : dstRect
  const right = srcIsLeft ? dstRect : srcRect
  const inSpread =
    inSlotTotal > 1 ? Math.min(20, (right.h * 0.58) / (inSlotTotal - 1)) : 0
  const inOffset =
    inSlotTotal > 1 ? (inSlotIndex - (inSlotTotal - 1) / 2) * inSpread : 0
  const startX = left.x + left.w
  const startY = left.y + left.h / 2 + parallelShift
  const endX = right.x
  const endY =
    right.y + right.h / 2 + (inSlotTotal > 1 ? inOffset : parallelShift)
  const gapX = Math.max(60, endX - startX)
  const busX =
    startX +
    Math.min(38, gapX * 0.25) +
    (inSlotTotal > 1 ? (inSlotIndex % 2) * 10 : 0)
  const path = `M ${startX} ${startY} L ${busX} ${startY} L ${busX} ${endY} L ${endX} ${endY}`
  const labelY =
    endY + (inSlotTotal > 1 ? (inSlotIndex % 2 === 0 ? -13 : 13) : 0)
  return {
    path,
    startX,
    startY,
    endX,
    endY,
    labelX: busX + (endX - busX) * 0.52,
    labelY,
    firstPort: srcIsLeft ? edge.source_if_name : edge.target_if_name,
    secondPort: srcIsLeft ? edge.target_if_name : edge.source_if_name,
    firstName: srcIsLeft ? srcName : dstName,
    secondName: srcIsLeft ? dstName : srcName,
    isComb: false,
  }
}

function TopologyEdgeInner({
  id,
  source,
  target,
  data,
}: EdgeProps<TopologyFlowEdge>) {
  const srcNode = useInternalNode(source)
  const dstNode = useInternalNode(target)
  if (!data || !srcNode || !dstNode) return null

  const {
    edge,
    direction,
    hint,
    parallelIndex,
    parallelTotal,
    inSlotIndex,
    inSlotTotal,
    showLabels,
    showTraffic,
    selected,
    highlighted,
    dimmed,
    srcName,
    dstName,
    transit,
  } = data

  const srcRect: NodeRect = {
    x: srcNode.internals.positionAbsolute.x,
    y: srcNode.internals.positionAbsolute.y,
    w: srcNode.measured.width ?? TOPOLOGY_NODE_WIDTH,
    h: srcNode.measured.height ?? TOPOLOGY_NODE_HEIGHT,
  }
  const dstRect: NodeRect = {
    x: dstNode.internals.positionAbsolute.x,
    y: dstNode.internals.positionAbsolute.y,
    w: dstNode.measured.width ?? TOPOLOGY_NODE_WIDTH,
    h: dstNode.measured.height ?? TOPOLOGY_NODE_HEIGHT,
  }

  const geom = buildTreeEdgeGeometry(
    srcRect,
    dstRect,
    edge,
    direction,
    hint,
    parallelIndex,
    parallelTotal,
    inSlotIndex,
    inSlotTotal,
    srcName,
    dstName
  )

  const statusKind = edgeStatusKind(edge)
  const isTransit = Boolean(transit)
  const isDanger =
    statusKind === "down" || statusKind === "crit" || statusKind === "stale"

  const stroke = selected
    ? "var(--primary)"
    : highlighted
      ? isDanger
        ? "var(--destructive)"
        : statusKind === "warn" || isTransit
          ? "var(--warning)"
          : "var(--primary)"
      : isDanger
        ? "var(--destructive)"
        : statusKind === "warn" || isTransit
          ? "var(--warning)"
          : statusKind === "unidirectional"
            ? "var(--info)"
            : "color-mix(in oklab, var(--foreground) 55%, transparent)"

  const strokeDasharray =
    statusKind === "down" || statusKind === "stale"
      ? "3 5"
      : isTransit || statusKind === "unidirectional"
        ? "6 4"
        : undefined

  const strokeWidth = selected
    ? 3.5
    : highlighted
      ? 3
      : statusKind === "warn" || statusKind === "crit" || isTransit
        ? 2.4
        : 2

  const hasTraffic =
    edge.rx_bps !== null &&
    edge.rx_bps !== undefined &&
    edge.tx_bps !== null &&
    edge.tx_bps !== undefined

  const util = edge.utilization_pct ?? 0
  const trafficLabel =
    statusKind === "down"
      ? "DOWN"
      : statusKind === "stale"
        ? "STALE"
        : isTransit
          ? ""
          : hasTraffic
            ? `↓${formatBps(edge.rx_bps)} ↑${formatBps(edge.tx_bps)}${util >= 70 ? ` ${util.toFixed(0)}%` : ""}`
            : ""

  const firstIsSource = geom.firstName === srcName
  const srcSide = { name: edge.source_if_name, alias: edge.source_if_alias }
  const dstSide = { name: edge.target_if_name, alias: edge.target_if_alias }
  const portLabel = isTransit
    ? "L2"
    : formatEdgeLinkLabel(
        firstIsSource ? srcSide : dstSide,
        firstIsSource ? dstSide : srcSide,
        edge.protocol,
        geom.isComb ? 10 : 13
      )
  const fullTitle = isTransit && transit
    ? `${geom.firstName} (${geom.firstPort || "?"}) ⇄ ${geom.secondName} (${geom.secondPort || "?"}) · via ${transit.hopNames.join(" → ")}`
    : `${geom.firstName} (${geom.firstPort || "?"}) ${edge.bidirectional ? "⇄" : "→"} ${geom.secondName} (${geom.secondPort || "?"})`
  const showPill = showLabels || selected || highlighted

  return (
    <>
      <BaseEdge
        id={id}
        path={geom.path}
        style={{
          stroke,
          strokeWidth,
          strokeDasharray,
          strokeLinecap: "square",
          strokeLinejoin: "miter",
          opacity: dimmed ? 0.14 : 1,
          cursor: "pointer",
        }}
      />
      <rect
        fill={stroke}
        height={5}
        style={{ opacity: dimmed ? 0.14 : 1, pointerEvents: "none" }}
        width={5}
        x={geom.startX - 2.5}
        y={geom.startY - 2.5}
      />
      <rect
        fill={stroke}
        height={5}
        style={{ opacity: dimmed ? 0.14 : 1, pointerEvents: "none" }}
        width={5}
        x={geom.endX - 2.5}
        y={geom.endY - 2.5}
      />
      <path
        d={geom.path}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        style={{ cursor: "pointer", pointerEvents: "stroke" }}
        onClick={(ev) => {
          ev.stopPropagation()
          data.onSelect(edge.id)
        }}
      />
      {showPill ? (
        <EdgeLabelRenderer>
          <button
            aria-label={`Link ${fullTitle}`}
            className={cn(
              "nodrag nopan pointer-events-auto absolute rounded-none border-2 border-border bg-card px-1.5 py-0.5 text-center font-mono text-[9.5px] font-bold leading-tight text-foreground shadow-brutal-sm transition-opacity duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              selected &&
                "bg-primary text-primary-foreground hover:bg-primary",
              highlighted && !selected && "border-primary",
              !selected &&
                !highlighted &&
                (statusKind === "down" || statusKind === "stale") &&
                "border-destructive text-destructive",
              !selected &&
                !highlighted &&
                isTransit &&
                !isDanger &&
                "border-dashed border-warning text-warning",
              !selected && !highlighted && statusKind === "warn" && "border-warning",
              !selected && !highlighted && statusKind === "crit" && "border-destructive",
              dimmed && "opacity-15"
            )}
            onClick={(ev) => {
              ev.stopPropagation()
              data.onSelect(edge.id)
            }}
            style={{
              left: 0,
              top: 0,
              transform: `translate(-50%, -50%) translate(${geom.labelX}px, ${geom.labelY}px)`,
              zIndex: selected ? 30 : highlighted ? 20 : 10,
            }}
            title={fullTitle}
            type="button"
          >
            <span className="whitespace-nowrap">{portLabel}</span>
            {showTraffic && trafficLabel ? (
              <span className="block whitespace-nowrap text-[8.5px] font-extrabold opacity-90">
                {trafficLabel}
              </span>
            ) : null}
          </button>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}

export const TopologyEdgeLine = memo(TopologyEdgeInner)
