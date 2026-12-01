#!/usr/bin/env python3
"""Initialize and fail-closed validate requirement evidence outside the frozen baseline."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "master" / "requirements.json"
LEDGER = ROOT / "evidence" / "requirement-status.csv"
FIELDS = [
    "requirement_id", "module", "phase", "category", "requirement", "test_id",
    "implementation_status", "implementation_paths", "assertion_ref", "command",
    "expected", "actual", "exit_code", "skipped_count", "commit", "timestamp", "environment",
    "artifact_path", "artifact_sha256", "live_status", "automation", "limitations",
]
ENGINEERING = {
    "NOT_STARTED", "IMPLEMENTED_UNVERIFIED", "PASS_ENGINEERING", "FAIL",
    "BLOCKED_EXTERNAL", "NOT_APPLICABLE_WITH_OWNER_APPROVAL",
}
LIVE = {"NOT_CONNECTED", "PARTIAL", "VERIFIED", "STALE", "REVOKED", "BLOCKED"}
AUTOMATION = {"UNASSESSED", "A0", "A1", "A2", "A3", "A4"}


def requirements() -> list[dict[str, object]]:
    document = json.loads(SOURCE.read_text(encoding="utf-8"))
    items = document["requirements"]
    if len(items) != document["count"] or len({item["id"] for item in items}) != len(items):
        raise ValueError("requirements.json has a count or uniqueness mismatch")
    return items


def initialize() -> None:
    if LEDGER.exists():
        raise FileExistsError(f"Refusing to overwrite existing evidence ledger: {LEDGER}")
    LEDGER.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    for item in requirements():
        rows.append({
            "requirement_id": item["id"],
            "module": item["module"],
            "phase": item["phase"],
            "category": item["category"],
            "requirement": item["requirement"],
            "test_id": item["test_id"],
            "implementation_status": "NOT_STARTED",
            "implementation_paths": "",
            "assertion_ref": "",
            "command": "",
            "expected": "",
            "actual": "",
            "exit_code": "",
            "skipped_count": "",
            "commit": "",
            "timestamp": "",
            "environment": "",
            "artifact_path": "",
            "artifact_sha256": "",
            "live_status": "NOT_CONNECTED",
            "automation": "UNASSESSED",
            "limitations": "",
        })
    with LEDGER.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print(f"Initialized {len(rows)} requirement records at {LEDGER.relative_to(ROOT)}")


def validate() -> None:
    expected = {item["id"]: item for item in requirements()}
    with LEDGER.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames != FIELDS:
            raise ValueError("Evidence ledger columns do not match the required schema")
        rows = list(reader)
    identifiers = [row["requirement_id"] for row in rows]
    duplicates = [identifier for identifier, count in Counter(identifiers).items() if count > 1]
    if duplicates:
        raise ValueError(f"Duplicate requirement IDs: {duplicates[:5]}")
    missing = sorted(set(expected) - set(identifiers))
    extra = sorted(set(identifiers) - set(expected))
    if missing or extra or len(rows) != len(expected):
        raise ValueError(f"Requirement denominator mismatch: missing={missing[:5]}, extra={extra[:5]}")

    completed = Counter()
    for row in rows:
        identifier = row["requirement_id"]
        source = expected[identifier]
        for field in ("module", "phase", "category", "requirement", "test_id"):
            if row[field] != source[field]:
                raise ValueError(f"Frozen source field changed for {identifier}: {field}")
        status = row["implementation_status"]
        if status not in ENGINEERING:
            raise ValueError(f"Invalid engineering status for {identifier}: {status}")
        if row["live_status"] not in LIVE:
            raise ValueError(f"Invalid live status for {identifier}: {row['live_status']}")
        if row["automation"] not in AUTOMATION:
            raise ValueError(f"Invalid automation level for {identifier}: {row['automation']}")
        completed[f"{row['module']}:{status}"] += 1
        if status != "PASS_ENGINEERING":
            continue
        required = [
            "implementation_paths", "assertion_ref", "command", "expected", "actual",
            "exit_code", "skipped_count", "commit", "timestamp", "environment", "artifact_path", "artifact_sha256",
        ]
        absent = [field for field in required if not row[field].strip()]
        if absent:
            raise ValueError(f"PASS_ENGINEERING {identifier} lacks evidence fields: {absent}")
        if row["exit_code"] != "0" or row["skipped_count"] != "0":
            raise ValueError(f"PASS_ENGINEERING {identifier} has nonzero exit or skipped tests")
        relative = Path(row["artifact_path"])
        artifact = (ROOT / relative).resolve()
        if ROOT not in artifact.parents or not artifact.is_file():
            raise ValueError(f"Evidence artifact is absent or outside project for {identifier}: {relative}")
        digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
        if digest != row["artifact_sha256"].lower():
            raise ValueError(f"Evidence artifact hash mismatch for {identifier}: {relative}")

    print(f"Validated exact denominator: {len(rows)} IDs ({dict(Counter(row['module'] for row in rows))})")
    print(f"Status counts: {dict(completed)}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("initialize", "validate"))
    args = parser.parse_args()
    try:
        initialize() if args.command == "initialize" else validate()
        return 0
    except (OSError, ValueError, KeyError) as error:
        print(f"evidence ledger error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
