"""Tests for the pure metric builder. Run from repo root:
    python -m unittest backend.scripts.olt_cdata.cdata_test
"""
import unittest

from backend.scripts.olt_cdata.cdata import build_metrics


def snapshot():
    return {
        "brief": {"Total": 3, "Register": 2, "Online": 2, "Active": 1, "OnuAlarm": 4},
        "device": {
            "Model": "FD1602S-B1", "CpuUsage": 12.5, "RamUsage": "40",
            "Uptime": "1000000", "Temp": 41,
        },
        "alarms": 2,
        "pons": [
            {"PonId": 1, "Online": 2, "Total": 3, "Stat": 1},
            {"PonId": 2, "Online": None, "Total": 0, "Stat": 1},
        ],
        "onus": [
            {"PonId": 1, "OnuId": 1, "OnuName": "onu-a", "OnuDesc": "desc-a", "RxPower": -21.5},
            {"PonId": 1, "OnuId": 2, "OnuName": "onu-b", "RxPower": None},
            {"PonId": 2, "OnuId": 1, "OnuName": "onu-c", "RxPower": "bad"},
            {"PonId": 2, "OnuId": 2, "OnuName": "onu-d", "RxPower": float("nan")},
        ],
    }


def by_name(metrics, name):
    return [m for m in metrics if m["metric"] == name]


class BuildMetricsTest(unittest.TestCase):
    def setUp(self):
        self.metrics = build_metrics(snapshot())

    def one(self, name):
        found = by_name(self.metrics, name)
        self.assertEqual(len(found), 1, f"expected one {name}, got {found}")
        return found[0]

    def test_scalars(self):
        expected = {
            "olt_cdata_total_onu": 3,
            "olt_cdata_registered_onu": 2,
            "olt_cdata_online_onu": 2,
            "olt_cdata_active_onu": 1,
            "olt_cdata_onu_alarm": 4,
            "olt_cdata_alarms_active": 2,
            "olt_cdata_cpu_pct": 12.5,
            "olt_cdata_ram_pct": 40,
            "olt_cdata_temp_c": 41,
            "olt_cdata_uptime_s": 1000,  # raw ms -> seconds
        }
        for name, value in expected.items():
            self.assertEqual(self.one(name)["value"], value, name)
            self.assertEqual(self.one(name)["labels"], {}, name)

    def test_pon_labels(self):
        online = by_name(self.metrics, "olt_cdata_pon_online")
        self.assertEqual(len(online), 1)  # pon 2 has null Online -> skipped
        self.assertEqual(online[0]["labels"], {"pon_id": "1"})
        self.assertEqual(online[0]["value"], 2)
        total = by_name(self.metrics, "olt_cdata_pon_total")
        self.assertEqual({m["labels"]["pon_id"] for m in total}, {"1", "2"})

    def test_rx_power_skips_invalid(self):
        rx = by_name(self.metrics, "olt_cdata_onu_rx_power_dbm")
        self.assertEqual(len(rx), 1)  # only onu-a has a finite number
        self.assertEqual(rx[0]["value"], -21.5)
        self.assertEqual(
            rx[0]["labels"],
            {"pon_id": "1", "onu_id": "1", "onu_name": "desc-a"},
        )

    def test_all_values_finite(self):
        for m in self.metrics:
            self.assertIsInstance(m["value"], float)
            self.assertEqual(m["value"], m["value"])  # NaN != NaN
            self.assertNotIn(m["value"], (float("inf"), float("-inf")))


if __name__ == "__main__":
    unittest.main()
