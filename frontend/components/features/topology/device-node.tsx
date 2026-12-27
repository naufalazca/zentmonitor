"use client"

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react"
import { Radio, Router } from "lucide-react"
import { memo } from "react"
import type { TopologyNode } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { LayoutDirection } from "./topology-layout"

export type DeviceNodeData = {
  node: TopologyNode
  selected: boolean
  highlighted: boolean
  transitHighlighted?: boolean
  dimmed: boolean
  direction: LayoutDirection
  leafCount: number
  leavesCollapsed: boolean
  linkCount?: number
  onToggleLeaves?: (nodeId: string) => void
}

export type TopologyFlowNode = Node<DeviceNodeData, "device">

const stripClass: Record<TopologyNode["status"], string> = {
  up: "bg-tone-lime",
  down: "bg-tone-coral",
  unmanaged: "bg-tone-sky",
  unknown: "bg-muted",
}

const badgeClass: Record<TopologyNode["status"], string> = {
  up: "bg-tone-lime text-tone-ink",
  down: "bg-tone-coral text-tone-ink",
  unmanaged: "bg-tone-sky text-tone-ink",
  unknown: "bg-muted text-muted-foreground",
}

const badgeText: Record<TopologyNode["status"], string> = {
  up: "UP",
  down: "DOWN",
  unmanaged: "BARU",
  unknown: "—",
}

const handleStyle = {
  width: 1,
  height: 1,
  opacity: 0,
  border: 0,
  background: "transparent",
  top: "50%",
  left: "50%",
  right: "auto",
  bottom: "auto",
  transform: "translate(-50%, -50%)",
  pointerEvents: "none" as const,
}

function shortPlatform(raw?: string): string {
  if (!raw) return ""
  const clean = raw.trim().replace(/^MikroTik\s+/i, "")
  return clean.length > 10 ? `${clean.slice(0, 9)}…` : clean
}

function DeviceNodeInner({ data }: NodeProps<TopologyFlowNode>) {
  const {
    node,
    selected,
    highlighted,
    transitHighlighted,
    dimmed,
    direction,
    leafCount,
    leavesCollapsed,
    linkCount,
    onToggleLeaves,
  } = data
  const isUnmanaged = node.kind === "unmanaged"
  const Icon = isUnmanaged ? Radio : Router
  const metaRight =
    !isUnmanaged &&
    node.status === "up" &&
    node.rtt_ms !== null &&
    node.rtt_ms !== undefined
      ? `${node.rtt_ms < 10 ? node.rtt_ms.toFixed(1) : Math.round(node.rtt_ms)}ms`
      : isUnmanaged && node.platform
        ? shortPlatform(node.platform)
        : ""

  const showLeafToggle = leafCount >= 2 && Boolean(onToggleLeaves)

  return (
    <div
      className={cn(
        "relative flex min-h-[72px] w-[212px] flex-col select-none rounded-none border-2 border-border bg-card shadow-brutal-sm transition-opacity duration-150",
        isUnmanaged && "border-dashed bg-muted/90",
        transitHighlighted && "border-warning bg-tone-yellow/15",
        highlighted && !selected && !transitHighlighted && "border-primary",
        selected && "outline-2 outline-offset-2 outline-primary shadow-brutal",
        dimmed && "opacity-20"
      )}
    >
      <Handle
        id="src"
        isConnectable={false}
        position={direction === "LR" ? Position.Right : Position.Bottom}
        style={handleStyle}
        type="source"
      />
      <Handle
        id="dst"
        isConnectable={false}
        position={direction === "LR" ? Position.Left : Position.Top}
        style={handleStyle}
        type="target"
      />
      <div
        className={cn(
          "h-1.5 w-full border-b-2 border-border",
          isUnmanaged && "border-dashed",
          stripClass[node.status]
        )}
      />
      <div className="flex flex-1 flex-col justify-between px-2.5 py-2">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Icon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span
              className="truncate text-xs font-black tracking-tight text-foreground"
              title={node.name}
            >
              {node.name}
            </span>
          </div>
          <span
            className={cn(
              "shrink-0 border border-border px-1.5 py-0 font-mono text-[8.5px] font-extrabold uppercase leading-tight",
              badgeClass[node.status]
            )}
          >
            {badgeText[node.status]}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
          <span className="truncate" title={node.host || node.mac || ""}>
            {node.host || node.mac || "—"}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 font-bold">
            {metaRight ? (
              <span className="text-[9.5px] text-muted-foreground">
                {metaRight}
              </span>
            ) : null}
            <span className="text-foreground/85">
              {linkCount ?? node.connected_count}L
            </span>
          </span>
        </div>
      </div>

      {showLeafToggle ? (
        <button
          aria-label={
            leavesCollapsed
              ? `Tampilkan ${leafCount} node leaf dari ${node.name}`
              : `Sembunyikan ${leafCount} node leaf dari ${node.name}`
          }
          className={cn(
            "nodrag nopan absolute z-20 cursor-pointer whitespace-nowrap rounded-none border-2 border-border px-1.5 py-0.5 font-mono text-[9px] font-extrabold leading-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            direction === "TB"
              ? "bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2"
              : "top-1/2 right-0 translate-x-1/2 -translate-y-1/2",
            leavesCollapsed
              ? "bg-tone-sky text-tone-ink shadow-brutal-sm"
              : "bg-card text-foreground hover:bg-muted"
          )}
          onClick={(ev) => {
            ev.stopPropagation()
            onToggleLeaves?.(node.id)
          }}
          type="button"
        >
          {leavesCollapsed ? `+ ${leafCount} leaf` : `− ${leafCount}`}
        </button>
      ) : null}
    </div>
  )
}

export const DeviceNode = memo(DeviceNodeInner)
