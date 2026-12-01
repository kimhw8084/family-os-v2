#!/usr/bin/env python3
"""Generate the explicit progressive-release requirement map from the frozen register.

Changing scope rules is deliberate: update qualification/release-scope.md and this
policy together, then regenerate the committed CSV and review every assignment.
"""

from __future__ import annotations

import csv
import argparse
import json
import re
from io import StringIO
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "master" / "requirements.json"
OUTPUT = ROOT / "qualification" / "release-scope.csv"

WALLET_CATEGORY_RELEASE = {
    "Application eligibility": "R1",
    "Benefit catalog": "R1",
    "Benefit maximization": "R1",
    "Benefit usage": "R1",
    "Card inventory": "R1",
    "Churning roadmap": "R1",
    "Data acquisition": "R1",
    "Deadline engine": "R1",
    "Economic ledger": "R1",
    "Family members": "R1",
    "Governing principles": "R1",
    "Infrastructure": "R1",
    "Interaction": "R1",
    "Notifications": "R1",
    "Payment protection": "R1",
    "Product catalog": "R1",
    "Reconciliation": "R1",
    "Renewal": "R1",
    "Reward valuation": "R1",
    "Rewards wallet": "R1",
    "Safe closure": "R1",
    "Security": "R1",
    "Supplemental controls": "R1",
    "Welcome bonuses": "R1",
    "AI concierge": "R2",
    "Bank churning": "R2",
    "Portfolio optimizer": "R2",
    "Promotions": "R2",
    "Purchase optimizer": "R2",
    "Travel": "R2",
    "Gift and prepaid wallet": "R3",
    "Protection and claims": "R3",
}

SCREEN_RELEASE = {
    "R430": "R1", "R431": "R1", "R432": "R1", "R433": "R1", "R434": "R1",
    "R435": "R1", "R436": "R2", "R437": "R2", "R438": "R1", "R439": "R1",
    "R440": "R1", "R441": "R1", "R442": "R1", "R443": "R1", "R444": "R1",
    "R445": "R3", "R446": "R3", "R447": "R3", "R448": "R1", "R449": "R2",
    "R450": "R1", "R451": "R2", "R452": "R1", "R453": "R1", "R454": "R1",
    "R455": "R2", "R456": "R1",
}

AUTONOMOUS_RELEASE = {
    "R513": "R1", "R514": "R2", "R515": "R1", "R516": "R2", "R517": "R1",
    "R518": "R2", "R519": "R2", "R520": "R2", "R521": "R2", "R522": "R1",
    "R523": "R1", "R524": "R1", "R525": "R1", "R526": "R1", "R527": "R1",
}

RELEASE_REASON = {
    "R1": "Immediate secure household workflow: persistent wallet, authorized source intake, purchase/return/refund, family coordination, and private operation.",
    "R2": "Advanced automation and optimization that depends on a qualified R1 private foundation.",
    "R3": "Remaining original scope that is not needed for safe daily household operation or the R2 automation layer.",
}


def release_for(item: dict[str, str]) -> str:
    identifier = item["id"]
    module = item["module"]
    category = item["category"]

    if module == "cross-module":
        return "R1"
    if module == "platform":
        if identifier == "PL082":
            return "R2"
        if identifier in {"PL083", "PL084"}:
            return "R3"
        return "R1"
    if module == "purchases":
        if category == "Price adjustment, warranty and alternative recovery":
            return "R2"
        if category == "Return logistics optimizer" and identifier in {f"PR{i:03}" for i in range(91, 99)}:
            return "R2"
        if category == "Visual purchase and returns experience" and identifier in {"PR172", "PR173"}:
            return "R2"
        return "R1"
    if module == "wallet":
        if category == "Screens":
            try:
                return SCREEN_RELEASE[identifier]
            except KeyError as error:
                raise ValueError(f"No screen scope rule for {identifier}") from error
        if category == "Autonomous operation":
            try:
                return AUTONOMOUS_RELEASE[identifier]
            except KeyError as error:
                raise ValueError(f"No autonomous operation scope rule for {identifier}") from error
        if category == "Qualification":
            return "R3" if identifier == "R600" else "R1"
        try:
            return WALLET_CATEGORY_RELEASE[category]
        except KeyError as error:
            raise ValueError(f"No wallet scope rule for category {category!r} ({identifier})") from error
    raise ValueError(f"No release scope rule for {module}/{category}/{identifier}")


def group_key(item: dict[str, str]) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", item["category"].lower()).strip("-")
    return f"{item['module']}.{slug}"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="validate the committed map without rewriting it")
    args = parser.parse_args()
    document = json.loads(SOURCE.read_text(encoding="utf-8"))
    requirements = document.get("requirements")
    if not isinstance(requirements, list) or len(requirements) != document.get("count"):
        raise ValueError("Frozen requirement register count mismatch")
    if len(requirements) != 971 or len({item["id"] for item in requirements}) != 971:
        raise ValueError("Release map must preserve the exact 971 unique requirement IDs")

    rows = []
    for item in requirements:
        release = release_for(item)
        rows.append({
            "requirement_id": item["id"],
            "module": item["module"],
            "category": item["category"],
            "release": release,
            "depends_on_release": "" if release == "R1" else "R1" if release == "R2" else "R1;R2",
            "dependency_group": group_key(item),
            "scope_reason": RELEASE_REASON[release],
        })
    output = StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    expected = output.getvalue()
    if args.check:
        if not OUTPUT.is_file() or OUTPUT.read_text(encoding="utf-8") != expected:
            raise ValueError("Committed release-scope.csv differs from deterministic policy; regenerate and review it")
        action = "Verified"
    else:
        OUTPUT.write_text(expected, encoding="utf-8", newline="")
        action = "Wrote"
    from collections import Counter
    counts = Counter(row["release"] for row in rows)
    print(f"{action} {len(rows)} requirement mappings: R1={counts['R1']}, R2={counts['R2']}, R3={counts['R3']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
