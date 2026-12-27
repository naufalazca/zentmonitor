"use client"

import {
  BaseEdge,
  EdgeLabelRenderer,
  useInternalNode,
  type Edge,
  type EdgeProps,
} from "@xyflow/react"
import { memo, useState } from "react"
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
  computeUtilization,
  edgeStatusKind,
  formatEdgeLinkLabel,
  formatSpeed,
  formatTrafficSummary,
  hasEdgeTraffic,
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
  const [hovered, setHovered] = useState(false)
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

  const isActiveHighlight = selected || highlighted || hovered

  const stroke = selected
    ? "var(--primary)"
    : highlighted || hovered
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
    : highlighted || hovered
      ? 3
      : statusKind === "warn" || statusKind === "crit" || isTransit
        ? 2.4
        : 2

  const transitPreview = transit?.targetTraffic &&
    hasEdgeTraffic(transit.targetTraffic.rxBps, transit.targetTraffic.txBps)
    ? { side: "dst" as const, data: transit.targetTraffic }
    : transit?.sourceTraffic &&
        hasEdgeTraffic(transit.sourceTraffic.rxBps, transit.sourceTraffic.txBps)
      ? { side: "src" as const, data: transit.sourceTraffic }
      : null

  const previewRx = isTransit ? transitPreview?.data.rxBps : edge.rx_bps
  const previewTx = isTransit ? transitPreview?.data.txBps : edge.tx_bps
  const previewSpeed = isTransit ? transitPreview?.data.speedBps : edge.speed_bps
  const hasTraffic = hasEdgeTraffic(previewRx, previewTx)
  const util = isTransit
    ? (computeUtilization(previewRx, previewTx, previewSpeed) ?? 0)
    : (edge.utilization_pct ?? 0)
  const hasUtil = isTransit
    ? computeUtilization(previewRx, previewTx, previewSpeed) != null
    : edge.utilization_pct != null

  const trafficCompact = hasTraffic
    ? formatTrafficSummary(previewRx, previewTx, false)
    : ""
  const trafficLabel =
    statusKind === "down"
      ? "DOWN"
      : statusKind === "stale"
        ? "STALE"
        : trafficCompact
          ? `${trafficCompact}${util >= 70 ? ` ${util.toFixed(0)}%` : ""}`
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
  const trafficTooltipText = hasTraffic
    ? formatTrafficSummary(previewRx, previewTx, true)
    : ""
  const fullTitle =
    isTransit && transit
      ? `${geom.firstName} (${geom.firstPort || "?"}) ⇄ ${geom.secondName} (${geom.secondPort || "?"}) · via ${transit.hopNames.join(" → ")}${trafficTooltipText ? ` · ${trafficTooltipText}` : ""}`
      : `${geom.firstName} (${geom.firstPort || "?"}) ${edge.bidirectional ? "⇄" : "→"} ${geom.secondName} (${geom.secondPort || "?"})${trafficTooltipText ? ` · ${trafficTooltipText}` : ""}`
  const showTrafficLine = showTraffic && Boolean(trafficLabel)
  const showPortLine = showLabels || selected || isActiveHighlight || !showTrafficLine
  const showPill = showLabels || showTrafficLine || selected || isActiveHighlight
  const showHoverCard = hovered && !selected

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
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <title>{fullTitle}</title>
      </path>
      {showPill ? (
        <EdgeLabelRenderer>
          <button
            aria-label={`Link ${fullTitle}`}
            className={cn(
              "nodrag nopan pointer-events-auto absolute rounded-none border-2 border-border bg-card px-1.5 py-0.5 text-center font-mono text-[9.5px] font-bold leading-tight text-foreground shadow-brutal-sm transition-opacity duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              selected &&
                "bg-primary text-primary-foreground hover:bg-primary",
              (highlighted || hovered) && !selected && "border-primary",
              !selected &&
                !highlighted &&
                !hovered &&
                (statusKind === "down" || statusKind === "stale") &&
                "border-destructive text-destructive",
              !selected &&
                !highlighted &&
                !hovered &&
                isTransit &&
                !isDanger &&
                "border-dashed border-warning text-warning",
              !selected &&
                !highlighted &&
                !hovered &&
                statusKind === "warn" &&
                "border-warning",
              !selected &&
                !highlighted &&
                !hovered &&
                statusKind === "crit" &&
                "border-destructive",
              dimmed && !hovered && "opacity-15"
            )}
            onClick={(ev) => {
              ev.stopPropagation()
              data.onSelect(edge.id)
            }}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            style={{
              left: 0,
              top: 0,
              transform: `translate(-50%, -50%) translate(${geom.labelX}px, ${geom.labelY}px)`,
              zIndex: selected ? 35 : hovered ? 40 : highlighted ? 20 : 10,
            }}
            title={fullTitle}
            type="button"
          >
            {showPortLine ? (
              <span className="whitespace-nowrap">{portLabel}</span>
            ) : null}
            {showTrafficLine ? (
              <span className="block whitespace-nowrap text-[8.5px] font-extrabold opacity-90">
                {trafficLabel}
              </span>
            ) : null}
          </button>
        </EdgeLabelRenderer>
      ) : null}
      {showHoverCard ? (
        <EdgeLabelRenderer>
          <div
            className="pointer-events-none absolute w-[220px] rounded-none border-2 border-border bg-card p-2 font-mono text-[9.5px] text-foreground shadow-brutal"
            style={{
              left: 0,
              top: 0,
              transform: `translate(-50%, calc(-100% - 20px)) translate(${geom.labelX}px, ${geom.labelY}px)`,
              zIndex: 50,
            }}
          >
            <div className="truncate font-black">
              {geom.firstName} ⇄ {geom.secondName}
            </div>
            <div className="mt-0.5 truncate text-[9px] text-muted-foreground">
              {geom.firstPort || "?"} ⇄ {geom.secondPort || "?"}
            </div>
            {isTransit && transit ? (
              <div className="mt-1.5 space-y-1 border-t border-border/50 pt-1.5 text-[9px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-muted-foreground">
                    SRC {edge.source_if_name || "?"}
                  </span>
                  <span className="shrink-0 font-bold tabular-nums">
                    {hasEdgeTraffic(
                      transit.sourceTraffic?.rxBps,
                      transit.sourceTraffic?.txBps
                    )
                      ? formatTrafficSummary(
                          transit.sourceTraffic?.rxBps,
                          transit.sourceTraffic?.txBps,
                          false
                        )
                      : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-muted-foreground">
                    DST {edge.target_if_name || "?"}
                  </span>
                  <span className="shrink-0 font-bold tabular-nums">
                    {hasEdgeTraffic(
                      transit.targetTraffic?.rxBps,
                      transit.targetTraffic?.txBps
                    )
                      ? formatTrafficSummary(
                          transit.targetTraffic?.rxBps,
                          transit.targetTraffic?.txBps,
                          false
                        )
                      : "—"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-1.5 border-t border-border/50 pt-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold tabular-nums">
                    {hasTraffic ? trafficTooltipText : "Traffic belum tersedia"}
                  </span>
                  {previewSpeed ? (
                    <span className="shrink-0 text-[9px] text-muted-foreground">
                      {formatSpeed(previewSpeed)}
                    </span>
                  ) : null}
                </div>
                {hasUtil ? (
                  <div className="mt-1 h-1.5 w-full overflow-hidden border border-border bg-background">
                    <div
                      className={cn(
                        "h-full",
                        util >= 90
                          ? "bg-destructive"
                          : util >= 70
                            ? "bg-warning"
                            : "bg-success"
                      )}
                      style={{ width: `${Math.min(100, util)}%` }}
                    />
                  </div>
                ) : null}
              </div>
            )}
            <div className="mt-1 text-[8.5px] font-bold uppercase tracking-wider text-muted-foreground">
              Klik untuk grafik traffic
            </div>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}

export const TopologyEdgeLine = memo(TopologyEdgeInner)
