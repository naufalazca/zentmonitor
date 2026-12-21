import { get } from "./client"

export type MonitoringResponse = {
  status: "ok" | "degraded"
  timestamp: string
  server: {
    goroutines: number
    heap_alloc_mb: number
    in_flight: number
    total_requests: number
    uptime_seconds: number
  }
  requests: { per_second: number; error_rate: number }
  database: {
    reachable: boolean
    latency_ms: number
    timescaledb: boolean
    metrics_hypertable: boolean
    stats: {
      rows: number
      netflow_rows: number
      rows_approximate: boolean
      insert_rate: number
      total_bytes: number
      chunks: number
      compressed_chunks: number
      pg_memory_bytes: number
      has_pg_memory: boolean
      error?: string
    }
    error?: string
  }
  poller: {
    running: boolean
    workers: number
    last_poll_at: string | null
    interval_seconds: number
    healthy: boolean
  }
}

export async function fetchMonitoring(): Promise<MonitoringResponse> {
  return get<MonitoringResponse>("/api/monitoring")
}
