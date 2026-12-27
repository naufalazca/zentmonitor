import type {
  DeviceInput,
  TopologyEdge,
  TopologyNode,
  TopologyNodePosition,
} from "@/lib/api"
import {
  TOPOLOGY_NODE_HEIGHT,
  TOPOLOGY_NODE_WIDTH,
  type EdgeRouteHint,
  type LayoutDirection,
} from "./topology-layout"

export type ParallelMeta = {
  index: number
  total: number
}

export type EdgeSlotMeta = {
  inSlotIndex: number
  inSlotTotal: number
}

export function formatBps(bps?: number | null): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps) || bps <= 0) {
    return "0"
  }
  if (bps >= 1_000_000_000) {
    return `${(bps / 1_000_000_000).toFixed(bps >= 10_000_000_000 ? 0 : 1)}G`
  }
  if (bps >= 1_000_000) {
    return `${(bps / 1_000_000).toFixed(bps >= 100_000_000 ? 0 : 1)}M`
  }
  if (bps >= 1_000) {
    return `${Math.round(bps / 1_000)}K`
  }
  return `${Math.round(bps)}`
}

export function formatSpeed(bps?: number | null): string {
  if (bps === null || bps === undefined || bps <= 0) return "—"
  if (bps >= 1_000_000_000) return `${+(bps / 1_000_000_000).toFixed(1)}G`
  if (bps >= 1_000_000) return `${Math.round(bps / 1_000_000)}M`
  if (bps >= 1_000) return `${Math.round(bps / 1_000)}K`
  return `${bps} bps`
}

export function shortPortName(name?: string): string {
  if (!name) return "?"
  return name
    .replace(/^sfp-sfpplus/i, "sfp+")
    .replace(/^sfpplus/i, "sfp+")
    .replace(/^TenGigabitEthernet/i, "Te")
    .replace(/^XGigabitEthernet/i, "XGi")
    .replace(/^GigabitEthernet/i, "Gi")
    .replace(/^FastEthernet/i, "Fa")
    .replace(/^TwentyFiveGigE/i, "25G")
    .replace(/^HundredGigE/i, "100G")
    .replace(/^Ethernet/i, "Eth")
}

export function compactPortName(name?: string, maxLen = 14): string {
  const trimmed = name?.trim() ?? ""
  if (!trimmed) return ""
  const short = shortPortName(trimmed)
  if (short.length <= maxLen) return short
  return `${short.slice(0, Math.max(1, maxLen - 1))}…`
}

export function formatEdgePortLabel(
  firstPort?: string,
  secondPort?: string,
  bidirectional?: boolean,
  protocol?: string,
  maxLen = 13
): string {
  const a = compactPortName(firstPort, maxLen)
  const b = compactPortName(secondPort, maxLen)
  if (a && b) {
    return `${a} ${bidirectional ? "⇄" : "→"} ${b}`
  }
  if (a) return a
  if (b) return b
  return (protocol || "LINK").toUpperCase()
}

const VLAN_NAME_PATTERNS = [
  /^vl(an)?[\s_-]?\d{1,4}\b/i, // vlan100, Vlan100, Vl100
  /^\d{1,4}\s*[-_:|]\s*\S/, // "1301 - Cyber"
  /\bvlan[\s_-]?\d{1,4}\b/i, // "uplink vlan 200"
  /^[a-z][\w/+-]*\.\d{1,4}$/i, // ether1.1301, Gi0/1.100
]

/** Returns the VLAN-looking text from an interface name or alias, or "". */
export function vlanLabelFromPort(name?: string, alias?: string): string {
  for (const raw of [name, alias]) {
    const text = raw?.trim()
    if (text && VLAN_NAME_PATTERNS.some((re) => re.test(text))) return text
  }
  return ""
}

/**
 * Edge label: VLAN first, otherwise the physical interface on the second end.
 */
export function formatEdgeLinkLabel(
  first: { name?: string; alias?: string },
  second: { name?: string; alias?: string },
  protocol?: string,
  maxLen = 13
): string {
  const vlanA = vlanLabelFromPort(first.name, first.alias)
  const vlanB = vlanLabelFromPort(second.name, second.alias)
  const vlanMax = maxLen + 9
  if (vlanA && vlanB) {
    return vlanA === vlanB
      ? compactVlanLabel(vlanA, vlanMax)
      : `${compactVlanLabel(vlanA, vlanMax)} / ${compactVlanLabel(vlanB, vlanMax)}`
  }
  if (vlanA || vlanB) return compactVlanLabel(vlanA || vlanB, vlanMax)
  const port = compactPortName(second.name, maxLen) || compactPortName(first.name, maxLen)
  return port || (protocol || "LINK").toUpperCase()
}

function compactVlanLabel(text: string, maxLen: number): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}…`
}

export function edgeOperDown(edge: TopologyEdge): boolean {
  return edge.source_oper_status === 2 || edge.target_oper_status === 2
}

export function edgeStatusKind(
  edge: TopologyEdge
): "down" | "stale" | "warn" | "crit" | "up" | "unidirectional" {
  if (edgeOperDown(edge)) return "down"
  if (edge.state === "stale") return "stale"
  if ((edge.utilization_pct ?? 0) >= 90) return "crit"
  if ((edge.utilization_pct ?? 0) >= 70) return "warn"
  if (!edge.bidirectional) return "unidirectional"
  return "up"
}

export function buildParallelMeta(
  edges: TopologyEdge[]
): Map<string, ParallelMeta> {
  const groups = new Map<string, string[]>()
  for (const edge of edges) {
    const a = edge.source_node_id
    const b = edge.target_node_id
    const pairKey = a < b ? `${a}\0${b}` : `${b}\0${a}`
    const list = groups.get(pairKey) ?? []
    list.push(edge.id)
    groups.set(pairKey, list)
  }

  const result = new Map<string, ParallelMeta>()
  for (const ids of groups.values()) {
    ids.sort()
    const total = ids.length
    ids.forEach((id, index) => {
      result.set(id, { index, total })
    })
  }
  return result
}

const protocolPriority: Record<string, number> = {
  lldp: 3,
  cdp: 2,
  mikrotik: 1,
}

function compareVisualEdgeQuality(a: TopologyEdge, b: TopologyEdge): number {
  const activeA = a.state !== "stale" ? 1 : 0
  const activeB = b.state !== "stale" ? 1 : 0
  if (activeB !== activeA) return activeB - activeA

  const bidiA = a.bidirectional ? 1 : 0
  const bidiB = b.bidirectional ? 1 : 0
  if (bidiB !== bidiA) return bidiB - bidiA

  const protoA = protocolPriority[a.protocol.toLowerCase()] ?? 0
  const protoB = protocolPriority[b.protocol.toLowerCase()] ?? 0
  if (protoB !== protoA) return protoB - protoA

  const portsA =
    (a.source_if_name?.trim() ? 1 : 0) + (a.target_if_name?.trim() ? 1 : 0)
  const portsB =
    (b.source_if_name?.trim() ? 1 : 0) + (b.target_if_name?.trim() ? 1 : 0)
  if (portsB !== portsA) return portsB - portsA

  const trafficA = a.rx_bps != null || a.tx_bps != null ? 1 : 0
  const trafficB = b.rx_bps != null || b.tx_bps != null ? 1 : 0
  if (trafficB !== trafficA) return trafficB - trafficA

  return (a.link_key || a.id).localeCompare(b.link_key || b.id)
}

export function dedupeVisualEdges(edges: TopologyEdge[]): TopologyEdge[] {
  const bestByPair = new Map<string, TopologyEdge>()
  for (const edge of edges) {
    const a = edge.source_node_id
    const b = edge.target_node_id
    const pairKey = a < b ? `${a}\0${b}` : `${b}\0${a}`
    const prev = bestByPair.get(pairKey)
    if (!prev || compareVisualEdgeQuality(edge, prev) < 0) {
      bestByPair.set(pairKey, edge)
    }
  }
  return Array.from(bestByPair.values())
}

export function buildEdgeSlotMeta(
  edges: TopologyEdge[],
  positions: Record<string, TopologyNodePosition>,
  direction: LayoutDirection,
  edgeHints: Record<string, EdgeRouteHint>
): Map<string, EdgeSlotMeta> {
  type SlotEntry = {
    edgeId: string
    parentSortCoord: number
  }
  const byChild = new Map<string, SlotEntry[]>()
  const result = new Map<string, EdgeSlotMeta>()

  for (const edge of edges) {
    const hint = edgeHints[edge.id]
    if (hint?.mode === "peer" || hint?.mode === "comb") continue
    const srcPos = positions[edge.source_node_id]
    const dstPos = positions[edge.target_node_id]
    if (!srcPos || !dstPos) continue

    const srcCX = srcPos.x + TOPOLOGY_NODE_WIDTH / 2
    const srcCY = srcPos.y + TOPOLOGY_NODE_HEIGHT / 2
    const dstCX = dstPos.x + TOPOLOGY_NODE_WIDTH / 2
    const dstCY = dstPos.y + TOPOLOGY_NODE_HEIGHT / 2

    if (direction === "TB") {
      if (Math.abs(srcCY - dstCY) < TOPOLOGY_NODE_HEIGHT * 0.75) continue
      const srcIsParent = srcCY <= dstCY
      const childId = srcIsParent ? edge.target_node_id : edge.source_node_id
      const parentSortCoord = srcIsParent ? srcCX : dstCX
      const list = byChild.get(childId) ?? []
      list.push({ edgeId: edge.id, parentSortCoord })
      byChild.set(childId, list)
    } else {
      if (Math.abs(srcCX - dstCX) < TOPOLOGY_NODE_WIDTH * 0.75) continue
      const srcIsParent = srcCX <= dstCX
      const childId = srcIsParent ? edge.target_node_id : edge.source_node_id
      const parentSortCoord = srcIsParent ? srcCY : dstCY
      const list = byChild.get(childId) ?? []
      list.push({ edgeId: edge.id, parentSortCoord })
      byChild.set(childId, list)
    }
  }

  for (const entries of byChild.values()) {
    entries.sort((a, b) =>
      a.parentSortCoord !== b.parentSortCoord
        ? a.parentSortCoord - b.parentSortCoord
        : a.edgeId.localeCompare(b.edgeId)
    )
    const total = entries.length
    entries.forEach((entry, index) => {
      result.set(entry.edgeId, { inSlotIndex: index, inSlotTotal: total })
    })
  }

  return result
}

export function unmanagedPrefill(node: TopologyNode): Partial<DeviceInput> {
  return {
    name: node.name,
    kind: "snmp",
    config: {
      host: node.host ?? "",
      port: 161,
      version: "2c",
      community: "public",
    },
    enabled: true,
    interval_seconds: 300,
    timeout_seconds: 25,
  }
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "—"
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return "—"
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (diffSec < 60) return `${diffSec} dtk lalu`
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} mnt lalu`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} jam lalu`
  return new Date(ts).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}
