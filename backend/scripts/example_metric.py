#!/usr/bin/env python3
"""Example collector script for ZentMonitor.

Contract: print a single JSON object to stdout:
    {"metrics": [{"metric": "name", "value": 1.23, "labels": {"k": "v"}}]}
Non-zero exit or invalid JSON marks the target poll as failed.
"""
import json
import random
import sys


def main() -> int:
    metrics = [
        {"metric": "script.demo", "value": round(random.uniform(0, 100), 2), "labels": {"source": "example"}},
        {"metric": "script.up", "value": 1, "labels": {}},
    ]
    json.dump({"metrics": metrics}, sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
