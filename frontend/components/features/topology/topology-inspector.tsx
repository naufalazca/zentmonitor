"use client"

import {
  Activity,
  Crosshair,
  Plus,
  RefreshCw,
  X,
} from "lucide-react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { TopologyEdge, TopologyNode } from "@/lib/api"
import { cn } from "@/lib/utils"
import { EdgeTrafficChart } from "./edge-traffic-chart"
import {
  edgeStatusKind,
  formatRelativeTime,
  formatSpeed,
  formatTrafficSummary,
  hasEdgeTraffic,
  type L2TransitInfo,
} from "./topology-utils"

type Props = {
  selectedNode: TopologyNode | null
  selectedEdge: TopologyEdge | null
  nodesById: Map<string, TopologyNode>
  edges: TopologyEdge[]
  transitMap?: Map<string, L2TransitInfo>
  focusNodeId: string | null
  scanning: boolean
  onClose: () => void
  onSelectNode: (nodeId: string) => void
  onSelectEdge: (edgeId: string) => void
  onToggleFocus: (nodeId: string) => void
  onScanTarget: (targetId: string) => void
  onAddMonitor: (node: TopologyNode) => void
  onRevealTransit?: (hopIds: string[]) => void
}

function statusBadgeVariant(
  status: TopologyNode["status"]
): "success" | "destructive" | "info" | "outline" {
  switch (status) {
    case "up":
      return "success"
    case "down":
      return "destructive"
    case "unmanaged":
      return "info"
    default:
      return "outline"
  }
}

function edgeBadge(
  edge: TopologyEdge,
  transit?: L2TransitInfo
): {
  label: string
  variant: "success" | "destructive" | "warning" | "outline"
} {
  const kind = edgeStatusKind(edge)
  if (kind === "down") return { label: "DOWN", variant: "destructive" }
  if (kind === "stale") return { label: "STALE", variant: "destructive" }
  if (transit) {
    return { label: `L2 · ${transit.hopCount} HOP`, variant: "warning" }
  }
  if (kind === "crit") {
    return {
      label: `${(edge.utilization_pct ?? 0).toFixed(0)}%`,
      variant: "destructive",
    }
  }
  if (kind === "warn") {
    return {
      label: `${(edge.utilization_pct ?? 0).toFixed(0)}%`,
      variant: "warning",
    }
  }
  return {
    label: edge.bidirectional ? "BIDI" : "1-ARAH",
    variant: edge.bidirectional ? "success" : "outline",
  }
}

export function TopologyInspector({
  selectedNode,
  selectedEdge,
  nodesById,
  edges,
  transitMap,
  focusNodeId,
  scanning,
  onClose,
  onSelectNode,
  onSelectEdge,
  onToggleFocus,
  onScanTarget,
  onAddMonitor,
  onRevealTransit,
}: Props) {
  if (!selectedNode && !selectedEdge) return null

  return (
    <aside
      aria-label="Detail inspektor topologi"
      className={cn(
        "pointer-events-auto absolute top-3 right-3 z-30 flex max-h-[calc(100%-64px)] flex-col border-2 border-border bg-card shadow-brutal-lg",
        selectedEdge
          ? "w-[min(360px,calc(100%-24px))]"
          : "w-[min(300px,calc(100%-24px))]"
      )}
    >
      {selectedEdge ? (
        <EdgeInspectorContent
          edge={selectedEdge}
          nodesById={nodesById}
          onClose={onClose}
          onRevealTransit={onRevealTransit}
          onSelectNode={onSelectNode}
          transit={transitMap?.get(selectedEdge.id)}
        />
      ) : selectedNode ? (
        <NodeInspectorContent
          edges={edges}
          focusNodeId={focusNodeId}
          node={selectedNode}
          nodesById={nodesById}
          onAddMonitor={onAddMonitor}
          onClose={onClose}
          onScanTarget={onScanTarget}
          onSelectEdge={onSelectEdge}
          onToggleFocus={onToggleFocus}
          scanning={scanning}
          transitMap={transitMap}
        />
      ) : null}
    </aside>
  )
}

function NodeInspectorContent({
  node,
  nodesById,
  edges,
  transitMap,
  focusNodeId,
  scanning,
  onClose,
  onSelectEdge,
  onToggleFocus,
  onScanTarget,
  onAddMonitor,
}: {
  node: TopologyNode
  nodesById: Map<string, TopologyNode>
  edges: TopologyEdge[]
  transitMap?: Map<string, L2TransitInfo>
  focusNodeId: string | null
  scanning: boolean
  onClose: () => void
  onSelectEdge: (edgeId: string) => void
  onToggleFocus: (nodeId: string) => void
  onScanTarget: (targetId: string) => void
  onAddMonitor: (node: TopologyNode) => void
}) {
  const connected = edges.filter(
    (e) => e.source_node_id === node.id || e.target_node_id === node.id
  )
  const isFocused = focusNodeId === node.id

  return (
    <>
      <div className="flex items-start justify-between gap-2 border-b-2 border-border bg-muted px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[9.5px] font-bold uppercase tracking-wider text-muted-foreground">
              {node.kind === "unmanaged"
                ? "Unmanaged baru"
                : node.vendor_profile || "Target SNMP"}
            </span>
            <Badge
              className="px-1.5 py-0 text-[9px]"
              variant={statusBadgeVariant(node.status)}
            >
              {node.status === "unmanaged" ? "BARU" : node.status.toUpperCase()}
            </Badge>
          </div>
          <h2 className="mt-0.5 truncate text-sm font-black tracking-tight">
            {node.name}
          </h2>
        </div>
        <button
          aria-label="Tutup panel detail"
          className="flex size-7 shrink-0 items-center justify-center border-2 border-border bg-card text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        <dl className="grid grid-cols-[74px_minmax(0,1fr)] gap-x-2 gap-y-1 font-mono text-[10.5px]">
          <dt className="font-bold uppercase text-muted-foreground">IP/Host</dt>
          <dd className="break-all font-bold">{node.host || "—"}</dd>
          {node.sys_name && node.sys_name !== node.name ? (
            <>
              <dt className="font-bold uppercase text-muted-foreground">
                SysName
              </dt>
              <dd className="break-all">{node.sys_name}</dd>
            </>
          ) : null}
          {node.platform ? (
            <>
              <dt className="font-bold uppercase text-muted-foreground">
                Platform
              </dt>
              <dd className="break-words">
                {node.platform}
                {node.version ? ` (${node.version})` : ""}
              </dd>
            </>
          ) : null}
          {node.mac ? (
            <>
              <dt className="font-bold uppercase text-muted-foreground">MAC</dt>
              <dd className="break-all">{node.mac}</dd>
            </>
          ) : null}
          {node.kind === "target" ? (
            <>
              <dt className="font-bold uppercase text-muted-foreground">
                Live
              </dt>
              <dd>
                {[
                  node.rtt_ms !== null && node.rtt_ms !== undefined
                    ? `RTT ${node.rtt_ms.toFixed(1)}ms`
                    : null,
                  node.cpu_pct !== null && node.cpu_pct !== undefined
                    ? `CPU ${node.cpu_pct.toFixed(0)}%`
                    : null,
                  node.mem_pct !== null && node.mem_pct !== undefined
                    ? `RAM ${node.mem_pct.toFixed(0)}%`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </dd>
              <dt className="font-bold uppercase text-muted-foreground">
                Dipindai
              </dt>
              <dd>{formatRelativeTime(node.last_scanned_at)}</dd>
            </>
          ) : null}
        </dl>

        {node.scan_error ? (
          <div className="border-2 border-destructive bg-destructive/10 p-2 font-mono text-[10px] text-destructive">
            {node.scan_error}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-1.5">
          <Button
            onClick={() => onToggleFocus(node.id)}
            size="xs"
            variant={isFocused ? "default" : "outline"}
          >
            <Crosshair aria-hidden="true" className="size-3" />
            {isFocused ? "Lepas 1-Hop" : "Fokus 1-Hop"}
          </Button>
          {node.kind === "target" && node.target_id ? (
            <>
              <Button
                disabled={scanning}
                onClick={() => onScanTarget(node.target_id!)}
                size="xs"
                variant="outline"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={cn("size-3", scanning && "animate-spin")}
                />
                Scan
              </Button>
              <Link
                className="inline-flex h-6 items-center gap-1 border-2 border-border bg-card px-2 font-mono text-[10px] font-bold hover:bg-muted"
                href="/sensor"
              >
                <Activity aria-hidden="true" className="size-3" />
                Sensor
              </Link>
            </>
          ) : (
            <Button onClick={() => onAddMonitor(node)} size="xs">
              <Plus aria-hidden="true" className="size-3" />
              Monitor
            </Button>
          )}
        </div>

        <div>
          <p className="mb-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Port Mapping ({connected.length})
          </p>
          {connected.length === 0 ? (
            <p className="border-2 border-dashed border-border p-2.5 text-center font-mono text-[10px] text-muted-foreground">
              Belum ada link terdeteksi.
            </p>
          ) : (
            <div className="space-y-1.5">
              {connected.map((edge) => {
                const isSrc = edge.source_node_id === node.id
                const myIf = isSrc ? edge.source_if_name : edge.target_if_name
                const peerId = isSrc ? edge.target_node_id : edge.source_node_id
                const peerIf = isSrc ? edge.target_if_name : edge.source_if_name
                const peerName = nodesById.get(peerId)?.name ?? peerId
                const transit = transitMap?.get(edge.id)
                const badge = edgeBadge(edge, transit)
                return (
                  <button
                    className="w-full border-2 border-border bg-background p-2 text-left font-mono text-[10px] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    key={edge.id}
                    onClick={() => onSelectEdge(edge.id)}
                    type="button"
                  >
                    <div className="flex items-center justify-between gap-1.5 font-bold">
                      <span className="truncate">
                        {myIf || "?"} → {peerName}
                      </span>
                      <Badge
                        className="shrink-0 px-1 py-0 text-[8.5px]"
                        variant={badge.variant}
                      >
                        {badge.label}
                      </Badge>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[9.5px] text-muted-foreground">
                      <span>[{peerIf || "?"}] · {edge.protocol.toUpperCase()}</span>
                      <span>
                        {transit
                          ? (() => {
                              const sideTraffic = isSrc
                                ? transit.sourceTraffic
                                : transit.targetTraffic
                              return hasEdgeTraffic(
                                sideTraffic?.rxBps,
                                sideTraffic?.txBps
                              )
                                ? formatTrafficSummary(
                                    sideTraffic?.rxBps,
                                    sideTraffic?.txBps
                                  )
                                : formatSpeed(sideTraffic?.speedBps)
                            })()
                          : hasEdgeTraffic(edge.rx_bps, edge.tx_bps)
                            ? formatTrafficSummary(edge.rx_bps, edge.tx_bps)
                            : formatSpeed(edge.speed_bps)}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

function EdgeInspectorContent({
  edge,
  nodesById,
  transit,
  onClose,
  onSelectNode,
  onRevealTransit,
}: {
  edge: TopologyEdge
  nodesById: Map<string, TopologyNode>
  transit?: L2TransitInfo
  onClose: () => void
  onSelectNode: (nodeId: string) => void
  onRevealTransit?: (hopIds: string[]) => void
}) {
  const srcNode = nodesById.get(edge.source_node_id)
  const dstNode = nodesById.get(edge.target_node_id)
  const badge = edgeBadge(edge, transit)
  const util = edge.utilization_pct ?? 0
  const fillClass =
    edgeStatusKind(edge) === "down" ||
    edgeStatusKind(edge) === "crit" ||
    edgeStatusKind(edge) === "stale"
      ? "bg-destructive"
      : edgeStatusKind(edge) === "warn"
        ? "bg-warning"
        : "bg-success"

  return (
    <>
      <div className="flex items-start justify-between gap-2 border-b-2 border-border bg-muted px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[9.5px] font-bold uppercase tracking-wider text-muted-foreground">
              {transit ? "Detail Link Transit L2" : "Detail Link"}
            </span>
            <Badge className="px-1.5 py-0 text-[9px]" variant={badge.variant}>
              {badge.label}
            </Badge>
          </div>
          <h2 className="mt-0.5 truncate font-mono text-xs font-black">
            {edge.source_if_name || "?"} ⇄ {edge.target_if_name || "?"}
          </h2>
        </div>
        <button
          aria-label="Tutup panel detail"
          className="flex size-7 shrink-0 items-center justify-center border-2 border-border bg-card text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        <dl className="grid grid-cols-[74px_minmax(0,1fr)] gap-x-2 gap-y-1 font-mono text-[10.5px]">
          <dt className="font-bold uppercase text-muted-foreground">Sumber</dt>
          <dd className="break-words font-bold">
            {srcNode?.name ?? edge.source_node_id}
            <div className="font-normal text-muted-foreground">
              {edge.source_if_name || "?"}
              {edge.source_if_alias ? ` · ${edge.source_if_alias}` : ""}
            </div>
          </dd>
          <dt className="font-bold uppercase text-muted-foreground">Tujuan</dt>
          <dd className="break-words font-bold">
            {dstNode?.name ?? edge.target_node_id}
            <div className="font-normal text-muted-foreground">
              {edge.target_if_name || "?"}
              {edge.target_if_alias ? ` · ${edge.target_if_alias}` : ""}
            </div>
          </dd>
          <dt className="font-bold uppercase text-muted-foreground">
            Protokol
          </dt>
          <dd className="uppercase">{edge.protocol}</dd>
          <dt className="font-bold uppercase text-muted-foreground">Arah</dt>
          <dd>
            {transit
              ? "Transit L2 (unmanaged)"
              : edge.bidirectional
                ? "Bidirectional"
                : "1-Arah"}
          </dd>
          <dt className="font-bold uppercase text-muted-foreground">
            Confidence
          </dt>
          <dd className="uppercase">{edge.confidence}</dd>
          {edge.shared_segment ? (
            <>
              <dt className="font-bold uppercase text-muted-foreground">
                Segmen
              </dt>
              <dd>L2 Bersama</dd>
            </>
          ) : null}
          <dt className="font-bold uppercase text-muted-foreground">Speed</dt>
          <dd>{formatSpeed(edge.speed_bps)}</dd>
          <dt className="font-bold uppercase text-muted-foreground">Traffic</dt>
          <dd>
            {transit ? (
              <div className="space-y-0.5 tabular-nums">
                <div>
                  <span className="text-muted-foreground">SRC:</span>{" "}
                  {hasEdgeTraffic(
                    transit.sourceTraffic?.rxBps,
                    transit.sourceTraffic?.txBps
                  )
                    ? formatTrafficSummary(
                        transit.sourceTraffic?.rxBps,
                        transit.sourceTraffic?.txBps,
                        true
                      )
                    : "—"}
                </div>
                <div>
                  <span className="text-muted-foreground">DST:</span>{" "}
                  {hasEdgeTraffic(
                    transit.targetTraffic?.rxBps,
                    transit.targetTraffic?.txBps
                  )
                    ? formatTrafficSummary(
                        transit.targetTraffic?.rxBps,
                        transit.targetTraffic?.txBps,
                        true
                      )
                    : "—"}
                </div>
              </div>
            ) : hasEdgeTraffic(edge.rx_bps, edge.tx_bps) ? (
              formatTrafficSummary(edge.rx_bps, edge.tx_bps, true)
            ) : (
              "—"
            )}
          </dd>
          <dt className="font-bold uppercase text-muted-foreground">
            Terakhir
          </dt>
          <dd>{formatRelativeTime(edge.last_seen_at)}</dd>
        </dl>

        <EdgeTrafficChart
          dstNode={dstNode}
          edge={edge}
          srcNode={srcNode}
          transit={transit}
        />

        {transit ? (
          <div className="space-y-2 border-2 border-dashed border-warning bg-warning/10 p-2.5 font-mono text-[10px]">
            <p className="text-[9.5px] font-extrabold uppercase tracking-wider text-warning">
              Switch Transit Disembunyikan ({transit.hopCount})
            </p>
            <ol className="space-y-1">
              {transit.hopNames.map((name, idx) => (
                <li
                  className="border border-border/50 bg-background/60 px-2 py-1"
                  key={transit.hopIds[idx]}
                >
                  <span className="font-bold">
                    {idx + 1}. {name}
                  </span>
                  {transit.hopHosts[idx] ? (
                    <span className="block text-[9px] text-muted-foreground">
                      {transit.hopHosts[idx]}
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
            <p className="text-[9.5px] leading-snug text-muted-foreground">
              Jalur antar perangkat terdaftar melewati node unmanaged. Traffic
              live tidak digabungkan agar tetap akurat.
            </p>
            {onRevealTransit ? (
              <Button
                className="w-full"
                onClick={() => onRevealTransit(transit.hopIds)}
                size="xs"
                variant="outline"
              >
                Tampilkan Switch Transit
              </Button>
            ) : null}
          </div>
        ) : null}

        {edge.utilization_pct !== null && edge.utilization_pct !== undefined ? (
          <div>
            <div className="mb-1 flex justify-between font-mono text-[10px] font-bold">
              <span>UTILISASI</span>
              <span>{util.toFixed(1)}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden border-2 border-border bg-background">
              <div
                className={cn("h-full transition-all", fillClass)}
                style={{ width: `${Math.min(100, util)}%` }}
              />
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-1.5">
          {srcNode ? (
            <Button
              onClick={() => onSelectNode(srcNode.id)}
              size="xs"
              variant="outline"
            >
              {srcNode.name}
            </Button>
          ) : null}
          {dstNode ? (
            <Button
              onClick={() => onSelectNode(dstNode.id)}
              size="xs"
              variant="outline"
            >
              {dstNode.name}
            </Button>
          ) : null}
        </div>
      </div>
    </>
  )
}
