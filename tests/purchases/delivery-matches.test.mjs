import assert from "node:assert/strict";
import test from "node:test";
import { matchLifecycleItemReference } from "../../packages/modules/purchases/ingestion.ts";

const first = { itemRef: "item-1", asin: { value: "B012345678", status: "unverified" } };
const second = { itemRef: "item-2", asin: { value: "B087654321", status: "unverified" } };

test("PR029 — a single explicit ASIN suggests one order unit but keeps the delivery unverified", () => {
  const actual = matchLifecycleItemReference({ kind: "asin", value: "B012345678", status: "unverified" }, [first, second]);
  assert.deepEqual(actual, {
    state: "matched_unverified", itemRef: "item-1", matchBasis: "explicit_asin", sourceCoverage: "unknown",
    reason: "One order unit has the same explicit ASIN; lifecycle date and source remain unverified.",
  });
});

test("PR029 — repeated ASIN units are ambiguous instead of assigning one package arbitrarily", () => {
  const actual = matchLifecycleItemReference({ kind: "asin", value: "B012345678", status: "unverified" }, [
    first, { itemRef: "item-3", asin: { value: "B012345678", status: "unverified" } },
  ]);
  assert.deepEqual(actual, {
    state: "ambiguous", itemRef: null, matchBasis: null, sourceCoverage: "unknown", reason: "multiple_order_units_share_asin",
  });
});

test("PR029 — missing, malformed, stale, or non-ASIN references never fall back to title matching", () => {
  const references = [
    null,
    { kind: "asin", value: null, status: "unknown" },
    { kind: "asin", value: "B012345678", status: "stale" },
    { kind: "asin", value: "Synthetic power cable", status: "unverified" },
    { kind: "sku", value: "B012345678", status: "unverified" },
  ];
  for (const reference of references) {
    const actual = matchLifecycleItemReference(reference, [first]);
    assert.equal(actual.state, "unmatched");
    assert.equal(actual.itemRef, null);
    assert.equal(actual.sourceCoverage, "unknown");
  }
});

test("PR029 — an item with an unknown ASIN cannot be selected by an email identifier", () => {
  const actual = matchLifecycleItemReference({ kind: "asin", value: "B012345678", status: "unverified" }, [
    { itemRef: "item-unknown", asin: { value: "B012345678", status: "unknown" } },
  ]);
  assert.deepEqual(actual, {
    state: "unmatched", itemRef: null, matchBasis: null, sourceCoverage: "unknown", reason: "asin_not_present_on_order_items",
  });
});

test("PR029 — matching never creates a delivered or canonical state", () => {
  const actual = matchLifecycleItemReference({ kind: "asin", value: "B012345678", status: "unverified" }, [first]);
  assert.equal("delivered" in actual, false);
  assert.equal("canonicalEffects" in actual, false);
  assert.equal(actual.state, "matched_unverified");
});
