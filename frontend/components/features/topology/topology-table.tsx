"use client"

import { Plus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { TopologyEdge, TopologyNode } from "@/lib/api"
import {
  edgeStatusKind,
  formatSpeed,
  formatTrafficSummary,
  hasEdgeTraffic,
  type L2TransitInfo,
} from "./topology-utils"

type Props = {
  edges: TopologyEdge[]
  nodesById: Map<string, TopologyNode>
  transitMap?: Map<string, L2TransitInfo>
  onSelectEdge: (edgeId: string) => void
  onAddMonitor: (node: TopologyNode) => void
}

export function TopologyTable({
  edges,
  nodesById,
  transitMap,
  onSelectEdge,
  onAddMonitor,
}: Props) {
  if (edges.length === 0) {
    return (
      <div className="flex h-[calc(100svh-148px)] min-h-[460px] flex-col items-center justify-center border-2 border-dashed border-border bg-card p-8 text-center">
        <p className="font-semibold">Tidak ada link yang cocok</p>
        <p className="mt-1 font-mono text-xs text-muted-foreground">
          Ubah filter atau jalankan Scan Topologi untuk mendeteksi neighbor.
        </p>
      </div>
    )
  }

  return (
    <div className="h-[calc(100svh-148px)] min-h-[460px] overflow-auto bg-card">
      <table className="w-full min-w-[880px] border-collapse text-left text-xs">
        <thead className="sticky top-0 z-10 border-b-2 border-border bg-muted font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-4 py-3">Device Sumber</th>
            <th className="px-4 py-3">Interface Sumber</th>
            <th className="px-2 py-3 text-center">⇄</th>
            <th className="px-4 py-3">Interface Tujuan</th>
            <th className="px-4 py-3">Device Tujuan</th>
            <th className="px-4 py-3">Protokol</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3">Traffic Live</th>
            <th className="px-4 py-3 text-right">Aksi</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/35">
          {edges.map((edge) => {
            const src = nodesById.get(edge.source_node_id)
            const dst = nodesById.get(edge.target_node_id)
            const transit = transitMap?.get(edge.id)
            const kind = edgeStatusKind(edge)
            const badgeVariant =
              kind === "down" || kind === "stale" || kind === "crit"
                ? "destructive"
                : kind === "warn" || transit
                  ? "warning"
                  : edge.bidirectional
                    ? "success"
                    : "outline"
            const badgeLabel =
              kind === "down"
                ? "DOWN"
                : kind === "stale"
                  ? "STALE"
                  : transit
                    ? `L2 · ${transit.hopCount}H`
                    : kind === "crit" || kind === "warn"
                      ? `${(edge.utilization_pct ?? 0).toFixed(0)}%`
                      : edge.bidirectional
                        ? "BIDI"
                        : "1-ARAH"

            return (
              <tr
                className="cursor-pointer transition-colors hover:bg-muted"
                key={edge.id}
                onClick={() => onSelectEdge(edge.id)}
              >
                <td className="px-4 py-3">
                  <div className="font-bold">{src?.name ?? edge.source_node_id}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {src?.host || "—"}
                  </div>
                </td>
                <td className="px-4 py-3 font-mono">
                  <div className="font-bold">{edge.source_if_name || "?"}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {edge.source_if_alias || "—"}
                  </div>
                </td>
                <td className="px-2 py-3 text-center font-mono font-black">⇄</td>
                <td className="px-4 py-3 font-mono">
                  <div className="font-bold">{edge.target_if_name || "?"}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {edge.target_if_alias || "—"}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5 font-bold">
                    <span>{dst?.name ?? edge.target_node_id}</span>
                    {dst?.kind === "unmanaged" ? (
                      <Badge className="px-1 py-0 text-[8.5px]" variant="info">
                        BARU
                      </Badge>
                    ) : null}
                  </div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {dst?.host || "—"}
                  </div>
                </td>
                <td className="px-4 py-3 font-mono uppercase">
                  <div>{transit ? "L2" : edge.protocol}</div>
                  {transit ? (
                    <div
                      className="max-w-[140px] truncate text-[9.5px] normal-case text-muted-foreground"
                      title={`via ${transit.hopNames.join(" → ")}`}
                    >
                      via {transit.hopNames.join(" → ")}
                    </div>
                  ) : null}
                </td>
                <td className="px-4 py-3">
                  <Badge className="px-1.5 py-0 text-[9px]" variant={badgeVariant}>
                    {badgeLabel}
                  </Badge>
                </td>
                <td className="px-4 py-3 font-mono whitespace-nowrap">
                  {(() => {
                    if (transit) {
                      const pick = hasEdgeTraffic(
                        transit.targetTraffic?.rxBps,
                        transit.targetTraffic?.txBps
                      )
                        ? transit.targetTraffic
                        : transit.sourceTraffic
                      if (pick && hasEdgeTraffic(pick.rxBps, pick.txBps)) {
                        return (
                          <span title="Traffic port endpoint (transit L2 tidak digabungkan)">
                            {formatTrafficSummary(pick.rxBps, pick.txBps)}
                          </span>
                        )
                      }
                      return (
                        <span className="text-muted-foreground">
                          {formatSpeed(pick?.speedBps ?? edge.speed_bps)}
                        </span>
                      )
                    }
                    if (hasEdgeTraffic(edge.rx_bps, edge.tx_bps)) {
                      return (
                        <span>
                          {formatTrafficSummary(edge.rx_bps, edge.tx_bps)}
                        </span>
                      )
                    }
                    return (
                      <span className="text-muted-foreground">
                        {formatSpeed(edge.speed_bps)}
                      </span>
                    )
                  })()}
                </td>
                <td className="px-4 py-3 text-right">
                  {dst?.kind === "unmanaged" ? (
                    <Button
                      onClick={(ev) => {
                        ev.stopPropagation()
                        onAddMonitor(dst)
                      }}
                      size="sm"
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                      Monitor
                    </Button>
                  ) : (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Lihat →
                    </span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
