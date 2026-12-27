import { get, send, sendRaw } from "./client"

export type TopologyNodePosition = {
  x: number
  y: number
}

export type TopologyNode = {
  id: string
  kind: "target" | "unmanaged"
  target_id?: string
  name: string
  host?: string
  vendor_profile?: string
  sys_name?: string
  platform?: string
  version?: string
  mac?: string
  corporate_id?: string | null
  status: "up" | "down" | "unknown" | "unmanaged"
  rtt_ms?: number | null
  cpu_pct?: number | null
  mem_pct?: number | null
  interface_count: number
  connected_count: number
  last_scanned_at?: string | null
  scan_error?: string
  position?: TopologyNodePosition | null
}

export type TopologyEdge = {
  id: string
  link_key: string
  source_node_id: string
  source_kind: "target" | "unmanaged"
  source_if_index?: string
  source_if_name?: string
  source_if_alias?: string
  target_node_id: string
  target_kind: "target" | "unmanaged"
  target_if_index?: string
  target_if_name?: string
  target_if_alias?: string
  protocol: string
  bidirectional: boolean
  confidence: string
  shared_segment: boolean
  is_manual: boolean
  state: "active" | "stale"
  source_oper_status?: number | null
  target_oper_status?: number | null
  rx_bps?: number | null
  tx_bps?: number | null
  speed_bps?: number | null
  utilization_pct?: number | null
  first_seen_at: string
  last_seen_at: string
}

export type TopologyStats = {
  total_nodes: number
  managed_nodes: number
  unmanaged_nodes: number
  online_nodes: number
  down_nodes: number
  total_links: number
  active_links: number
  stale_links: number
  bidirectional_links: number
}

export type TopologyScanStatus = {
  running: boolean
  target_id?: string
  scanned: number
  total: number
  started_at?: string | null
  finished_at?: string | null
  last_errors?: Record<string, string>
}

export type TopologyGraph = {
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  stats: TopologyStats
  scan_status: TopologyScanStatus
  layout_updated_at?: string | null
}

export type TopologyScanTriggerResponse = {
  started: boolean
  already_running?: boolean
  status: TopologyScanStatus
}

export type TopologyDeviceInterface = {
  target_id: string
  if_index: string
  name: string
  descr: string
  alias: string
  if_type: number
  speed_bps: number
  oper_status: number
  mac_address: string
  ip_addresses: string[]
  last_seen_at: string
}

export type TopologyDiscoveredNeighbor = {
  id: string
  source_target_id: string
  local_if_index: string
  local_if_name: string
  observation_key: string
  protocol: "lldp" | "cdp" | "mikrotik"
  remote_ip: string
  remote_mac: string
  remote_chassis_id: string
  remote_identity: string
  remote_platform: string
  remote_version: string
  remote_port_id: string
  remote_port_desc: string
  matched_target_id?: string | null
  matched_if_index: string
  match_method: string
  confidence: string
  unmanaged_key: string
  state: "active" | "stale"
  missed_scans: number
  first_seen_at: string
  last_seen_at: string
}

export type TargetNeighborsDetail = {
  target_id: string
  target_name: string
  fingerprint?: {
    target_id: string
    sys_name: string
    sys_descr: string
    sys_object_id: string
    chassis_id: string
    scanned_at: string
    last_error: string
  } | null
  interfaces: TopologyDeviceInterface[]
  neighbors: TopologyDiscoveredNeighbor[]
}

export async function fetchTopology(): Promise<TopologyGraph> {
  return get<TopologyGraph>("/api/topology")
}

export async function triggerTopologyScan(
  targetId?: string
): Promise<TopologyScanTriggerResponse> {
  return send<TopologyScanTriggerResponse>(
    "POST",
    "/api/topology/scan",
    targetId ? { target_id: targetId } : {}
  )
}

export async function fetchTopologyScanStatus(): Promise<TopologyScanStatus> {
  return get<TopologyScanStatus>("/api/topology/scan/status")
}

export async function fetchTargetNeighbors(
  targetId: string
): Promise<TargetNeighborsDetail> {
  return get<TargetNeighborsDetail>(
    `/api/topology/targets/${encodeURIComponent(targetId)}/neighbors`
  )
}

export async function saveTopologyLayout(
  positions: Record<string, TopologyNodePosition>
): Promise<{
  scope: string
  positions: Record<string, TopologyNodePosition>
  updated_at: string
}> {
  return send("PUT", "/api/topology/layout", { positions })
}

export async function resetTopologyLayout(): Promise<void> {
  await sendRaw("DELETE", "/api/topology/layout")
}
