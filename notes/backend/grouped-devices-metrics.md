# Notes: Grouped Devices Metrics Backend

## Current state

Backend mengembalikan metric sebagai row flat. Field `display` hanya label presentasi, bukan grouping. Group `system`, `cpu`, `memory`, `interfaces`, dan `health` saat ini hanya tersedia di konfigurasi poller SNMP.

Endpoint historis menerima satu metric per request:

```text
GET /api/metrics?target_id=<id>&metric=<name>&from=<RFC3339>&to=<RFC3339>&limit=<n>
```

Frontend saat ini harus fetch latest, menentukan group, lalu fetch historical berulang untuk setiap metric.

## Target

Frontend menerima data yang sudah grouped dari backend. Pertimbangkan endpoint:

```text
GET /api/metrics/available?target_id=<id>
```

Contoh response:

```json
[
  {
    "group": "interfaces",
    "label": "Interfaces",
    "metrics": [
      { "name": "ifInOctets", "display": "RX Bytes" },
      { "name": "ifOutOctets", "display": "TX Bytes" }
    ]
  },
  {
    "group": "cpu",
    "label": "CPU",
    "metrics": [
      { "name": "hrProcessorLoad", "display": "CPU Load" }
    ]
  }
]
```

## Backend plan considerations

- Reuse metadata group dari SNMP profile, jangan duplikasi mapping di frontend.
- Tentukan apakah grouping memakai endpoint availability khusus atau response metric baru.
- Pertahankan `metric`, `labels`, `display`, dan `display_value`.
- Identitas interface harus `(metric, labels.ifIndex)`, bukan hanya `labels.name`.
- Historical query saat ini hanya satu metric. Pertimbangkan repeated/comma-separated metrics atau grouped history endpoint agar tidak N requests.
- Metric custom/unknown masuk fallback group stabil seperti `other`.
- Pertahankan endpoint flat untuk kompatibilitas.
- Tambahkan test mapping group, unknown metric, deduplikasi interface, dan empty group.
