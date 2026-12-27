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

export type EndpointTraffic = {
  rxBps?: number | null
  txBps?: number | null
  speedBps?: number | null
}

export type L2TransitInfo = {
  hopIds: string[]
  hopNames: string[]
  hopHosts: string[]
  hopCount: number
  protocol: string
  sourceTraffic?: EndpointTraffic
  targetTraffic?: EndpointTraffic
}

export type ContractedTopologyResult = {
  edges: TopologyEdge[]
  transitMap: Map<string, L2TransitInfo>
}

function undirectedPairKey(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`
}

function edgeSideFor(edge: TopologyEdge, nodeId: string) {
  const isSrc = edge.source_node_id === nodeId
  return {
    ifIndex: isSrc ? edge.source_if_index : edge.target_if_index,
    ifName: isSrc ? edge.source_if_name : edge.target_if_name,
    ifAlias: isSrc ? edge.source_if_alias : edge.target_if_alias,
    operStatus: isSrc ? edge.source_oper_status : edge.target_oper_status,
  }
}

function edgeSideTraffic(
  edge: TopologyEdge,
  nodeId: string
): EndpointTraffic | undefined {
  const isSrc = edge.source_node_id === nodeId
  const rxBps = isSrc ? edge.rx_bps : edge.tx_bps
  const txBps = isSrc ? edge.tx_bps : edge.rx_bps
  const speedBps = edge.speed_bps
  if (rxBps == null && txBps == null && speedBps == null) return undefined
  return { rxBps, txBps, speedBps }
}

/**
 * Contracts chains of unmanaged nodes that bridge two or more visible managed
 * targets into synthetic direct edges, so hiding third-party L2 switches never
 * splits the registered topology.
 */
export function contractUnmanagedBridges(
  allNodes: TopologyNode[],
  candidateEdges: TopologyEdge[],
  visibleTargetIds: Set<string>
): ContractedTopologyResult {
  const nodesById = new Map<string, TopologyNode>()
  for (const node of allNodes) nodesById.set(node.id, node)

  const isUnmanaged = (id: string) => nodesById.get(id)?.kind === "unmanaged"

  const directEdges: TopologyEdge[] = []
  const directPairKeys = new Set<string>()
  const directDegree = new Map<string, number>()

  const unmanagedAdj = new Map<string, Array<{ to: string; edge: TopologyEdge }>>()
  const targetLinksByUnmanaged = new Map<
    string,
    Array<{ targetId: string; edge: TopologyEdge }>
  >()

  for (const edge of candidateEdges) {
    const u = edge.source_node_id
    const v = edge.target_node_id
    if (u === v) continue

    const uTarget = visibleTargetIds.has(u)
    const vTarget = visibleTargetIds.has(v)
    if (uTarget && vTarget) {
      directEdges.push(edge)
      directPairKeys.add(undirectedPairKey(u, v))
      directDegree.set(u, (directDegree.get(u) ?? 0) + 1)
      directDegree.set(v, (directDegree.get(v) ?? 0) + 1)
      continue
    }

    const uUnmg = isUnmanaged(u)
    const vUnmg = isUnmanaged(v)
    if (uUnmg && vUnmg) {
      const lu = unmanagedAdj.get(u) ?? []
      lu.push({ to: v, edge })
      unmanagedAdj.set(u, lu)
      const lv = unmanagedAdj.get(v) ?? []
      lv.push({ to: u, edge })
      unmanagedAdj.set(v, lv)
    } else if (uTarget && vUnmg) {
      const list = targetLinksByUnmanaged.get(v) ?? []
      list.push({ targetId: u, edge })
      targetLinksByUnmanaged.set(v, list)
    } else if (vTarget && uUnmg) {
      const list = targetLinksByUnmanaged.get(u) ?? []
      list.push({ targetId: v, edge })
      targetLinksByUnmanaged.set(u, list)
    }
  }

  const transitMap = new Map<string, L2TransitInfo>()
  const syntheticEdges: TopologyEdge[] = []
  const emittedPairs = new Set<string>(directPairKeys)

  const visitedUnmanaged = new Set<string>()
  const seeds = Array.from(targetLinksByUnmanaged.keys()).sort()

  for (const seed of seeds) {
    if (visitedUnmanaged.has(seed)) continue
    const compUnmanaged = new Set<string>([seed])
    const queue = [seed]
    visitedUnmanaged.add(seed)
    while (queue.length > 0) {
      const cur = queue.shift()!
      for (const next of unmanagedAdj.get(cur) ?? []) {
        if (!compUnmanaged.has(next.to)) {
          compUnmanaged.add(next.to)
          visitedUnmanaged.add(next.to)
          queue.push(next.to)
        }
      }
    }

    const targetSet = new Set<string>()
    for (const uid of compUnmanaged) {
      for (const att of targetLinksByUnmanaged.get(uid) ?? []) {
        targetSet.add(att.targetId)
      }
    }
    if (targetSet.size < 2) continue

    const orderedTargets = Array.from(targetSet).sort((aId, bId) => {
      const dA = directDegree.get(aId) ?? 0
      const dB = directDegree.get(bId) ?? 0
      if (dB !== dA) return dB - dA
      const nA = nodesById.get(aId)
      const nB = nodesById.get(bId)
      const uA = nA?.status === "up" ? 1 : 0
      const uB = nB?.status === "up" ? 1 : 0
      if (uB !== uA) return uB - uA
      const nameCmp = (nA?.name ?? aId).localeCompare(nB?.name ?? bId, "id-ID", {
        numeric: true,
      })
      if (nameCmp !== 0) return nameCmp
      return aId.localeCompare(bId)
    })

    // Shortest-path BFS from the hub target through this unmanaged component so
    // an N-target shared L2 switch becomes a clean star rather than a clique.
    const hub = orderedTargets[0]
    type PrevStep = { prevNode: string; edge: TopologyEdge }
    const prevByNode = new Map<string, PrevStep>()
    const bfsQueue: string[] = []
    const visitedInComp = new Set<string>()

    for (const uid of compUnmanaged) {
      for (const att of targetLinksByUnmanaged.get(uid) ?? []) {
        if (att.targetId !== hub) continue
        if (!visitedInComp.has(uid)) {
          visitedInComp.add(uid)
          prevByNode.set(uid, { prevNode: hub, edge: att.edge })
          bfsQueue.push(uid)
        }
      }
    }

    while (bfsQueue.length > 0) {
      const cur = bfsQueue.shift()!
      for (const next of unmanagedAdj.get(cur) ?? []) {
        if (!compUnmanaged.has(next.to) || visitedInComp.has(next.to)) continue
        visitedInComp.add(next.to)
        prevByNode.set(next.to, { prevNode: cur, edge: next.edge })
        bfsQueue.push(next.to)
      }
    }

    // Track shortest target attachment for each other target in the component.
    const bestExitByTarget = new Map<
      string,
      { unmanagedId: string; edge: TopologyEdge; dist: number }
    >()
    const distByUnmanaged = new Map<string, number>()
    for (const uid of visitedInComp) {
      let d = 0
      let cursor: string | undefined = uid
      while (cursor && cursor !== hub) {
        d++
        cursor = prevByNode.get(cursor)?.prevNode
      }
      distByUnmanaged.set(uid, d)
    }

    for (const uid of visitedInComp) {
      const d = distByUnmanaged.get(uid) ?? Number.POSITIVE_INFINITY
      for (const att of targetLinksByUnmanaged.get(uid) ?? []) {
        if (att.targetId === hub) continue
        const prevBest = bestExitByTarget.get(att.targetId)
        if (
          !prevBest ||
          d < prevBest.dist ||
          (d === prevBest.dist &&
            att.edge.state !== "stale" &&
            prevBest.edge.state === "stale")
        ) {
          bestExitByTarget.set(att.targetId, {
            unmanagedId: uid,
            edge: att.edge,
            dist: d,
          })
        }
      }
    }

    for (const targetId of orderedTargets.slice(1)) {
      const pk = undirectedPairKey(hub, targetId)
      if (emittedPairs.has(pk)) continue
      const exit = bestExitByTarget.get(targetId)
      if (!exit) continue

      const hopIdsRev: string[] = []
      const pathEdgesRev: TopologyEdge[] = [exit.edge]
      let cursor: string | undefined = exit.unmanagedId
      while (cursor && cursor !== hub) {
        hopIdsRev.push(cursor)
        const step = prevByNode.get(cursor)
        if (!step) break
        pathEdgesRev.push(step.edge)
        cursor = step.prevNode
      }

      const hopIds = hopIdsRev.reverse()
      const pathEdges = pathEdgesRev.reverse()
      const firstEdge = pathEdges[0]
      const lastEdge = pathEdges[pathEdges.length - 1]
      const srcSide = edgeSideFor(firstEdge, hub)
      const dstSide = edgeSideFor(lastEdge, targetId)

      const edgeId = `l2-transit:${pk}`
      const protocols = Array.from(
        new Set(pathEdges.map((e) => e.protocol.toLowerCase()).filter(Boolean))
      )
      const proto = protocols.length === 1 ? protocols[0] : "l2"
      const anyStale = pathEdges.some((e) => e.state === "stale")

      let firstSeen = pathEdges[0].first_seen_at
      let lastSeen = pathEdges[0].last_seen_at
      for (const e of pathEdges) {
        if (e.first_seen_at < firstSeen) firstSeen = e.first_seen_at
        if (e.last_seen_at > lastSeen) lastSeen = e.last_seen_at
      }

      syntheticEdges.push({
        id: edgeId,
        link_key: edgeId,
        source_node_id: hub,
        source_kind: "target",
        source_if_index: srcSide.ifIndex,
        source_if_name: srcSide.ifName,
        source_if_alias: srcSide.ifAlias,
        target_node_id: targetId,
        target_kind: "target",
        target_if_index: dstSide.ifIndex,
        target_if_name: dstSide.ifName,
        target_if_alias: dstSide.ifAlias,
        protocol: proto,
        bidirectional: false,
        confidence: "inferred",
        shared_segment: true,
        is_manual: false,
        state: anyStale ? "stale" : "active",
        source_oper_status: srcSide.operStatus,
        target_oper_status: dstSide.operStatus,
        first_seen_at: firstSeen,
        last_seen_at: lastSeen,
      })

      transitMap.set(edgeId, {
        hopIds,
        hopNames: hopIds.map((id) => nodesById.get(id)?.name ?? id),
        hopHosts: hopIds.map((id) => {
          const n = nodesById.get(id)
          return n?.host || n?.mac || ""
        }),
        hopCount: hopIds.length,
        protocol: proto,
        sourceTraffic: edgeSideTraffic(firstEdge, hub),
        targetTraffic: edgeSideTraffic(lastEdge, targetId),
      })
      emittedPairs.add(pk)
    }
  }

  return {
    edges: [...directEdges, ...syntheticEdges],
    transitMap,
  }
}

export function hasEdgeTraffic(
  rxBps?: number | null,
  txBps?: number | null
): boolean {
  return rxBps != null || txBps != null
}

export function formatTrafficSummary(
  rxBps?: number | null,
  txBps?: number | null,
  withUnit = false
): string {
  const suffix = withUnit ? "bps" : ""
  const parts: string[] = []
  if (rxBps != null) parts.push(`↓${formatBps(rxBps)}${suffix}`)
  if (txBps != null) parts.push(`↑${formatBps(txBps)}${suffix}`)
  return parts.join(withUnit ? " · " : " ")
}

export function computeUtilization(
  rxBps?: number | null,
  txBps?: number | null,
  speedBps?: number | null
): number | null {
  if (!speedBps || speedBps <= 0) return null
  if (rxBps == null && txBps == null) return null
  const peak = Math.max(rxBps ?? 0, txBps ?? 0)
  return Math.min(100, Math.round((peak / speedBps) * 1000) / 10)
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
