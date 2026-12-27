import dagre from "@dagrejs/dagre"
import type { TopologyEdge, TopologyNode, TopologyNodePosition } from "@/lib/api"

export type LayoutDirection = "TB" | "LR"

export const TOPOLOGY_NODE_WIDTH = 212
export const TOPOLOGY_NODE_HEIGHT = 72
export const COMB_TAP_WIDTH = 132

const COMPONENT_GAP = 140
const COMB_FANOUT_THRESHOLD = 5

export type EdgeRouteHint = {
  mode: "tree" | "comb" | "peer"
  spineX?: number
  parentId?: string
  childId?: string
}

export type TreeLayoutResult = {
  positions: Record<string, TopologyNodePosition>
  edgeHints: Record<string, EdgeRouteHint>
  leafChildrenByParent: Record<string, string[]>
}

const statusOrder: Record<TopologyNode["status"], number> = {
  up: 0,
  down: 1,
  unknown: 2,
  unmanaged: 3,
}

function compareNodePriority(a: TopologyNode, b: TopologyNode): number {
  const mA = a.kind === "target" ? 0 : 1
  const mB = b.kind === "target" ? 0 : 1
  if (mA !== mB) return mA - mB
  const sA = statusOrder[a.status] ?? 4
  const sB = statusOrder[b.status] ?? 4
  if (sA !== sB) return sA - sB
  const nameCmp = a.name.localeCompare(b.name, "id-ID", { numeric: true })
  if (nameCmp !== 0) return nameCmp
  return a.id.localeCompare(b.id)
}

function undirectedPairKey(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`
}

export function computeTreeLayout(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  direction: LayoutDirection = "TB"
): TreeLayoutResult {
  const nodeMap = new Map<string, TopologyNode>()
  const adj = new Map<string, Set<string>>()

  for (const node of nodes) {
    nodeMap.set(node.id, node)
    adj.set(node.id, new Set())
  }

  const edgesByPair = new Map<string, TopologyEdge[]>()
  for (const edge of edges) {
    const u = edge.source_node_id
    const v = edge.target_node_id
    if (u === v || !nodeMap.has(u) || !nodeMap.has(v)) continue
    adj.get(u)?.add(v)
    adj.get(v)?.add(u)
    const pk = undirectedPairKey(u, v)
    const list = edgesByPair.get(pk) ?? []
    list.push(edge)
    edgesByPair.set(pk, list)
  }

  const isolatedNodes: TopologyNode[] = []
  const visited = new Set<string>()
  const components: string[][] = []

  for (const node of nodes) {
    const neighbors = adj.get(node.id)
    if (!neighbors || neighbors.size === 0) {
      isolatedNodes.push(node)
      continue
    }
    if (visited.has(node.id)) continue
    const comp: string[] = []
    const queue = [node.id]
    visited.add(node.id)
    while (queue.length > 0) {
      const cur = queue.shift()!
      comp.push(cur)
      for (const next of adj.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next)
          queue.push(next)
        }
      }
    }
    components.push(comp)
  }

  isolatedNodes.sort(compareNodePriority)

  components.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length
    const mA = a.filter((id) => nodeMap.get(id)?.kind === "target").length
    const mB = b.filter((id) => nodeMap.get(id)?.kind === "target").length
    if (mB !== mA) return mB - mA
    const minA = a
      .map((id) => nodeMap.get(id)?.name ?? id)
      .sort((x, y) => x.localeCompare(y, "id-ID", { numeric: true }))[0] ?? ""
    const minB = b
      .map((id) => nodeMap.get(id)?.name ?? id)
      .sort((x, y) => x.localeCompare(y, "id-ID", { numeric: true }))[0] ?? ""
    return minA.localeCompare(minB, "id-ID", { numeric: true })
  })

  const positions: Record<string, TopologyNodePosition> = {}
  const edgeHints: Record<string, EdgeRouteHint> = {}
  const leafChildrenByParent: Record<string, string[]> = {}

  let cursorX = 0
  let cursorY = 0
  let globalMaxY = 0
  let hasConnected = false

  for (const comp of components) {
    hasConnected = true
    const compSet = new Set(comp)

    const managedNeighborCount = new Map<string, number>()
    for (const id of comp) {
      let count = 0
      for (const nb of adj.get(id) ?? []) {
        if (nodeMap.get(nb)?.kind === "target") count++
      }
      managedNeighborCount.set(id, count)
    }

    const ranked = [...comp].sort((aId, bId) => {
      const a = nodeMap.get(aId)!
      const b = nodeMap.get(bId)!
      const mA = a.kind === "target" ? 1 : 0
      const mB = b.kind === "target" ? 1 : 0
      if (mB !== mA) return mB - mA
      const mnA = managedNeighborCount.get(aId) ?? 0
      const mnB = managedNeighborCount.get(bId) ?? 0
      if (mnB !== mnA) return mnB - mnA
      const dA = adj.get(aId)?.size ?? 0
      const dB = adj.get(bId)?.size ?? 0
      if (dB !== dA) return dB - dA
      const uA = a.status === "up" ? 1 : 0
      const uB = b.status === "up" ? 1 : 0
      if (uB !== uA) return uB - uA
      const nameCmp = a.name.localeCompare(b.name, "id-ID", { numeric: true })
      if (nameCmp !== 0) return nameCmp
      return a.id.localeCompare(b.id)
    })

    const primaryRoot = ranked[0]
    const primaryNode = nodeMap.get(primaryRoot)!
    const primaryManagedCount = managedNeighborCount.get(primaryRoot) ?? 0
    const roots = [primaryRoot]

    if (primaryNode.kind === "target") {
      const tiedManaged = ranked.filter(
        (id) =>
          id !== primaryRoot &&
          nodeMap.get(id)?.kind === "target" &&
          (managedNeighborCount.get(id) ?? 0) === primaryManagedCount
      )
      if (tiedManaged.length === 1 && adj.get(primaryRoot)?.has(tiedManaged[0])) {
        roots.push(tiedManaged[0])
      }
    }

    const rootSet = new Set(roots)
    const depth = new Map<string, number>()
    const bfsQueue: string[] = []
    for (const r of roots) {
      depth.set(r, 0)
      bfsQueue.push(r)
    }
    while (bfsQueue.length > 0) {
      const cur = bfsQueue.shift()!
      const curDepth = depth.get(cur) ?? 0
      const nextNeighbors = [...(adj.get(cur) ?? [])].sort((a, b) =>
        compareNodePriority(nodeMap.get(a)!, nodeMap.get(b)!)
      )
      for (const nb of nextNeighbors) {
        if (!depth.has(nb)) {
          depth.set(nb, curDepth + 1)
          bfsQueue.push(nb)
        }
      }
    }

    const compLeavesByParent = new Map<string, string[]>()
    for (const id of comp) {
      if (rootSet.has(id)) continue
      const neighbors = adj.get(id)
      if (!neighbors || neighbors.size !== 1) continue
      const parentId = [...neighbors][0]
      const list = compLeavesByParent.get(parentId) ?? []
      list.push(id)
      compLeavesByParent.set(parentId, list)
    }

    const packedLeaves = new Set<string>()
    type PackedBlock = {
      virtualId: string
      parentId: string
      leaves: string[]
      cols: number
      rows: number
      colPitch: number
      rowPitch: number
      width: number
      height: number
    }
    const packedBlocks: PackedBlock[] = []

    for (const [parentId, leaves] of compLeavesByParent.entries()) {
      leaves.sort((a, b) => compareNodePriority(nodeMap.get(a)!, nodeMap.get(b)!))
      leafChildrenByParent[parentId] = leaves

      if (direction === "TB" && leaves.length > COMB_FANOUT_THRESHOLD) {
        const cols = Math.min(3, Math.ceil(leaves.length / 4))
        const rows = Math.ceil(leaves.length / cols)
        const colPitch = COMB_TAP_WIDTH + TOPOLOGY_NODE_WIDTH + 32
        const rowPitch = TOPOLOGY_NODE_HEIGHT + 24
        const width =
          (cols - 1) * colPitch + COMB_TAP_WIDTH + TOPOLOGY_NODE_WIDTH
        const height = (rows - 1) * rowPitch + TOPOLOGY_NODE_HEIGHT
        packedBlocks.push({
          virtualId: `__leafblock__:${parentId}`,
          parentId,
          leaves,
          cols,
          rows,
          colPitch,
          rowPitch,
          width,
          height,
        })
        for (const leafId of leaves) packedLeaves.add(leafId)
      }
    }

    const g = new dagre.graphlib.Graph()
    g.setDefaultEdgeLabel(() => ({}))
    g.setGraph(
      direction === "TB"
        ? {
            rankdir: "TB",
            nodesep: 64,
            ranksep: 136,
            edgesep: 32,
            ranker: "network-simplex",
            marginx: 24,
            marginy: 24,
          }
        : {
            rankdir: "LR",
            nodesep: 40,
            ranksep: 220,
            edgesep: 28,
            ranker: "network-simplex",
            marginx: 24,
            marginy: 24,
          }
    )

    if (roots.length === 2) {
      g.setNode("__root__", { width: 1, height: 1 })
      g.setEdge("__root__", roots[0])
      g.setEdge("__root__", roots[1])
    }

    for (const id of comp) {
      if (packedLeaves.has(id)) continue
      g.setNode(id, {
        width: TOPOLOGY_NODE_WIDTH,
        height: TOPOLOGY_NODE_HEIGHT,
      })
    }

    for (const block of packedBlocks) {
      g.setNode(block.virtualId, {
        width: block.width,
        height: block.height,
      })
      g.setEdge(block.parentId, block.virtualId)
    }

    const compEdgeIds: string[] = []
    for (const [pk, pairEdges] of edgesByPair.entries()) {
      const sample = pairEdges[0]
      const u = sample.source_node_id
      const v = sample.target_node_id
      if (!compSet.has(u) || !compSet.has(v)) continue
      if (packedLeaves.has(u) || packedLeaves.has(v)) continue
      const dU = depth.get(u) ?? 0
      const dV = depth.get(v) ?? 0
      if (dU === dV) {
        for (const edge of pairEdges) {
          edgeHints[edge.id] = { mode: "peer" }
          compEdgeIds.push(edge.id)
        }
        continue
      }
      const parentId = dU < dV ? u : v
      const childId = dU < dV ? v : u
      g.setEdge(parentId, childId)
      for (const edge of pairEdges) {
        edgeHints[edge.id] = { mode: "tree", parentId, childId }
        compEdgeIds.push(edge.id)
      }
      // Touch pk explicitly so pair grouping stays readable.
      void pk
    }

    dagre.layout(g)

    const compPositions: Record<string, TopologyNodePosition> = {}
    for (const id of comp) {
      if (packedLeaves.has(id)) continue
      const pos = g.node(id)
      if (!pos) continue
      compPositions[id] = {
        x: Math.round(pos.x - TOPOLOGY_NODE_WIDTH / 2),
        y: Math.round(pos.y - TOPOLOGY_NODE_HEIGHT / 2),
      }
    }

    const compSpineXs: number[] = []
    for (const block of packedBlocks) {
      const pos = g.node(block.virtualId)
      if (!pos) continue
      const blockLeft = pos.x - block.width / 2
      const blockTop = pos.y - block.height / 2
      block.leaves.forEach((leafId, idx) => {
        const col = Math.floor(idx / block.rows)
        const row = idx % block.rows
        const spineX = Math.round(blockLeft + col * block.colPitch)
        const leafX = Math.round(spineX + COMB_TAP_WIDTH)
        const leafY = Math.round(blockTop + row * block.rowPitch)
        compPositions[leafId] = { x: leafX, y: leafY }
        compSpineXs.push(spineX)

        const pairEdges =
          edgesByPair.get(undirectedPairKey(block.parentId, leafId)) ?? []
        for (const edge of pairEdges) {
          edgeHints[edge.id] = {
            mode: "comb",
            spineX,
            parentId: block.parentId,
            childId: leafId,
          }
          compEdgeIds.push(edge.id)
        }
      })
    }

    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY

    for (const pos of Object.values(compPositions)) {
      minX = Math.min(minX, pos.x)
      minY = Math.min(minY, pos.y)
      maxX = Math.max(maxX, pos.x + TOPOLOGY_NODE_WIDTH)
      maxY = Math.max(maxY, pos.y + TOPOLOGY_NODE_HEIGHT)
    }
    for (const sx of compSpineXs) {
      minX = Math.min(minX, sx)
    }

    if (!Number.isFinite(minX)) {
      minX = 0
      minY = 0
      maxX = TOPOLOGY_NODE_WIDTH
      maxY = TOPOLOGY_NODE_HEIGHT
    }

    const dx = Math.round(cursorX - minX)
    const dy = Math.round(cursorY - minY)

    for (const [id, pos] of Object.entries(compPositions)) {
      positions[id] = { x: pos.x + dx, y: pos.y + dy }
    }
    for (const eid of compEdgeIds) {
      const hint = edgeHints[eid]
      if (hint?.spineX !== undefined) {
        hint.spineX += dx
      }
    }

    globalMaxY = Math.max(globalMaxY, maxY + dy)

    if (direction === "TB") {
      cursorX += maxX - minX + COMPONENT_GAP
    } else {
      cursorY += maxY - minY + COMPONENT_GAP
    }
  }

  if (isolatedNodes.length > 0) {
    const startX = 0
    const startY = hasConnected ? Math.round(globalMaxY + 104) : 0
    const cols = hasConnected
      ? Math.min(5, isolatedNodes.length)
      : Math.min(4, Math.max(1, Math.ceil(Math.sqrt(isolatedNodes.length))))
    const gapX = hasConnected ? 36 : 40
    const gapY = hasConnected ? 24 : 28

    isolatedNodes.forEach((node, idx) => {
      const col = idx % cols
      const row = Math.floor(idx / cols)
      positions[node.id] = {
        x: startX + col * (TOPOLOGY_NODE_WIDTH + gapX),
        y: startY + row * (TOPOLOGY_NODE_HEIGHT + gapY),
      }
    })
  }

  return { positions, edgeHints, leafChildrenByParent }
}

export function computeDagreLayout(
  nodes: TopologyNode[],
  edges: TopologyEdge[],
  direction: LayoutDirection = "TB"
): Record<string, TopologyNodePosition> {
  return computeTreeLayout(nodes, edges, direction).positions
}
