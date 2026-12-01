import test from "node:test";
import assert from "node:assert/strict";
import {
  allocateLargestRemainder,
  allocateLineAmountToUnits,
  allocateOrderLevelCost,
  addOrderObservation,
  normalizedOrderFingerprint,
  reconcileCoverage,
  unitIdsForLine,
  validateOrderObservation,
} from "../../packages/modules/purchases/index.ts";

const evidence = (id, sourceId = "owner-import") => ({ evidenceId: id, sourceId, capturedAt: "2026-11-26T12:00:00Z", status: "verified", sourceKind: "owner" });
const order = (overrides = {}) => ({
  merchantId: "amazon-us",
  sourceProviderId: "eml-import",
  sourceAccountId: "retailer-account-1",
  purchaserId: "member-a",
  merchantOrderId: "ORDER-100",
  paymentReference: null,
  orderDate: "2026-11-01",
  currency: "USD",
  totalMinor: 2400,
  lines: [
    { merchantLineId: "line-a", title: "A", sku: null, asin: "A1", quantity: 1, itemMinor: 1000, taxMinor: 0, shippingMinor: 0, feeMinor: 0, discountMinor: 40, sellerId: "seller", condition: "new", fulfillment: "merchant" },
    { merchantLineId: "line-b", title: "B", sku: null, asin: "B1", quantity: 1, itemMinor: 1000, taxMinor: 0, shippingMinor: 0, feeMinor: 0, discountMinor: 40, sellerId: "seller", condition: "new", fulfillment: "merchant" },
    { merchantLineId: "line-c", title: "C", sku: null, asin: "C1", quantity: 1, itemMinor: 500, taxMinor: 0, shippingMinor: 0, feeMinor: 0, discountMinor: 20, sellerId: "seller", condition: "new", fulfillment: "merchant" },
  ],
  evidence: evidence("e-1"),
  sourceMessageId: "msg-1",
  normalizedAt: "2026-11-26T12:00:00Z",
  ...overrides,
});

test("PR013 largest-remainder allocation matches an independent cents oracle", () => {
  const allocated = allocateLargestRemainder(100, [
    { id: "line-c", weightMinor: 500 },
    { id: "line-a", weightMinor: 1000 },
    { id: "line-b", weightMinor: 1000 },
  ]);
  assert.deepEqual(Object.fromEntries(allocated.map((x) => [x.id, x.amountMinor])), { "line-c": 20, "line-a": 40, "line-b": 40 });
  assert.equal(allocated.reduce((sum, item) => sum + item.amountMinor, 0), 100);
});

test("PR013 ties use stable IDs and unknown bases remain unknown", () => {
  assert.deepEqual(allocateLargestRemainder(1, [
    { id: "unit-c", weightMinor: 1 }, { id: "unit-a", weightMinor: 1 }, { id: "unit-b", weightMinor: 1 },
  ]), [
    { id: "unit-c", amountMinor: 0 }, { id: "unit-a", amountMinor: 1 }, { id: "unit-b", amountMinor: 0 },
  ]);
  assert.deepEqual(allocateOrderLevelCost(25, [
    { id: "a", itemAmountMinor: 100 }, { id: "b", itemAmountMinor: null },
  ]), [
    { id: "a", amountMinor: null, reason: "basis_unknown" }, { id: "b", amountMinor: null, reason: "basis_unknown" },
  ]);
  assert.deepEqual(allocateOrderLevelCost(null, [{ id: "a", itemAmountMinor: 100 }]), [{ id: "a", amountMinor: null, reason: "amount_unknown" }]);
});

test("PR013 allocation properties preserve cents, bounds and permutation invariance", () => {
  for (let amount = 0; amount <= 100; amount += 1) {
    for (let a = 1; a <= 5; a += 1) {
      const weights = [
        { id: "unit-c", weightMinor: a },
        { id: "unit-a", weightMinor: 6 - a },
        { id: "unit-b", weightMinor: 3 },
      ];
      const allocated = allocateLargestRemainder(amount, weights);
      assert.equal(allocated.reduce((sum, item) => sum + item.amountMinor, 0), amount);
      assert.equal(allocated.every((item) => Number.isSafeInteger(item.amountMinor) && item.amountMinor >= 0), true);
      const forward = Object.fromEntries(allocated.map((item) => [item.id, item.amountMinor]));
      const reversed = Object.fromEntries(allocateLargestRemainder(amount, [...weights].reverse()).map((item) => [item.id, item.amountMinor]));
      assert.deepEqual(reversed, forward);
      for (const { id, weightMinor } of weights) {
        const exactNumerator = BigInt(amount) * BigInt(weightMinor);
        const totalWeight = BigInt(weights.reduce((sum, item) => sum + item.weightMinor, 0));
        const floor = exactNumerator / totalWeight;
        const actual = BigInt(forward[id]);
        assert.equal(actual === floor || actual === floor + 1n, true);
      }
    }
  }
});

test("PR010 identical quantity units receive stable, exact allocations", () => {
  const ids = unitIdsForLine("ORDER-100", "line-2", 3);
  assert.deepEqual(ids, ["ORDER-100:line-2:1", "ORDER-100:line-2:2", "ORDER-100:line-2:3"]);
  assert.deepEqual(allocateLineAmountToUnits(100, ids).map((item) => item.amountMinor), [34, 33, 33]);
  assert.equal(allocateLineAmountToUnits(null, ids).every((item) => item.amountMinor === null), true);
});

test("PR012 and PR023 keep missing components unknown and report total conflicts", () => {
  assert.equal(validateOrderObservation(order()).state, "consistent");
  const incomplete = order({ lines: [{ ...order().lines[0], taxMinor: null }] });
  assert.equal(validateOrderObservation(incomplete).state, "incomplete");
  const conflict = order({ totalMinor: 2401 });
  assert.deepEqual(validateOrderObservation(conflict), { state: "conflict", componentTotalMinor: 2400, reasons: ["line_component_total_mismatch"] });
});

test("PR022 repeated source is idempotent and another source attaches to the same order", () => {
  const first = order();
  const created = addOrderObservation(null, first);
  assert.equal(created.result, "new_order");
  const retry = addOrderObservation(created.record, first);
  assert.equal(retry.result, "duplicate_order_source");
  assert.equal(retry.record.version, 1);
  const exportImport = order({ sourceProviderId: "account-export", sourceMessageId: null, evidence: evidence("e-2", "account-export") });
  assert.equal(normalizedOrderFingerprint(first), normalizedOrderFingerprint(exportImport));
  const merged = addOrderObservation(retry.record, exportImport);
  assert.equal(merged.result, "new_source_same_order");
  assert.deepEqual(merged.record.sourceEvidenceIds, ["e-1", "e-2"]);
  assert.equal(merged.record.observations.length, 2);
});

test("PR021 and PR023 conflicting correction is preserved as an exception, not overwritten", () => {
  const first = addOrderObservation(null, order());
  const correction = order({ totalMinor: 2399, evidence: evidence("e-correction"), sourceProviderId: "csv-export", sourceMessageId: null });
  const result = addOrderObservation(first.record, correction);
  assert.equal(result.result, "conflicting_observation");
  assert.equal(result.record.firstObserved.totalMinor, 2400);
  assert.equal(result.record.conflict, true);
  assert.equal(result.record.observations.length, 2);
});

test("T-PR025-COVERAGE-01 PR003, PR024, PR025 reconcile bounded expected inventory without claiming source completeness", () => {
  assert.deepEqual(reconcileCoverage({ sourceAccountId: "acct", startDate: null, endDate: null, importedOrderIds: ["A"], expectedOrderIds: null, evidenceIds: ["e"] }), {
    missingOrderIds: null, unexpectedOrderIds: null, unresolvedOrderIds: [], unresolvedImportedCount: 0, unresolvedExpectedCount: 0,
    inventoryState: "unverified", sourceCoverage: "unknown",
  });
  assert.deepEqual(reconcileCoverage({ sourceAccountId: "acct", startDate: "2026-01-01", endDate: "2026-11-26", importedOrderIds: ["A"], expectedOrderIds: ["A", "B"], evidenceIds: ["e-account-inventory"] }), {
    missingOrderIds: ["B"], unexpectedOrderIds: [], unresolvedOrderIds: [], unresolvedImportedCount: 0, unresolvedExpectedCount: 0,
    inventoryState: "gaps", sourceCoverage: "unknown",
  });
  const expected = ["A", "B", "C"];
  const imported = ["B", "A", "A", "D"];
  const expectedMissing = expected.filter((id) => !imported.includes(id)).sort();
  const expectedUnexpected = [...new Set(imported)].filter((id) => !expected.includes(id)).sort();
  assert.deepEqual(reconcileCoverage({ sourceAccountId: "acct", startDate: "2026-01-01", endDate: "2026-11-26", importedOrderIds: imported, expectedOrderIds: expected, evidenceIds: ["e-account-inventory"] }), {
    missingOrderIds: expectedMissing, unexpectedOrderIds: expectedUnexpected, unresolvedOrderIds: [], unresolvedImportedCount: 0, unresolvedExpectedCount: 0,
    inventoryState: "gaps", sourceCoverage: "unknown",
  });
  assert.deepEqual(reconcileCoverage({ sourceAccountId: "acct", startDate: "2026-01-01", endDate: "2026-11-26", importedOrderIds: ["B", "A", "A"], expectedOrderIds: ["A", "B"], evidenceIds: ["e-account-inventory"] }), {
    missingOrderIds: [], unexpectedOrderIds: [], unresolvedOrderIds: [], unresolvedImportedCount: 0, unresolvedExpectedCount: 0,
    inventoryState: "matched", sourceCoverage: "unknown",
  });
});

test("T-PR025-COVERAGE-03: unknown-date records stay explicit and do not become false missing or extra orders", () => {
  const result = reconcileCoverage({ sourceAccountId: "acct", startDate: "2026-11-01", endDate: "2026-11-30",
    importedOrderIds: ["111-2222222-3333333"], expectedOrderIds: ["111-2222222-3333333", "444-5555555-6666666"],
    unresolvedOrderIds: ["111-2222222-3333333", "777-8888888-9999999"], unresolvedImportedCount: 1,
    evidenceIds: ["archive-evidence"] });
  const imported = new Set(["111-2222222-3333333"]);
  const expected = new Set(["111-2222222-3333333", "444-5555555-6666666"]);
  const unresolved = new Set(["111-2222222-3333333", "777-8888888-9999999"]);
  const independentMissing = [...expected].filter((id) => !imported.has(id) && !unresolved.has(id)).sort();
  const independentUnexpected = [...imported].filter((id) => !expected.has(id) && !unresolved.has(id)).sort();
  assert.deepEqual(result, { missingOrderIds: independentMissing, unexpectedOrderIds: independentUnexpected,
    unresolvedOrderIds: [...unresolved].sort(), unresolvedImportedCount: 1, unresolvedExpectedCount: 0,
    inventoryState: "gaps", sourceCoverage: "unknown" });
});

test("T-PR025-COVERAGE-02 PR025 coverage stays unverified without dates/evidence and rejects malformed identity input", () => {
  const base = { sourceAccountId: "acct", startDate: "2026-01-01", endDate: "2026-11-26", importedOrderIds: ["A"], expectedOrderIds: ["A"], evidenceIds: ["e-account-inventory"] };
  for (const override of [{ startDate: null }, { endDate: null }, { evidenceIds: [] }]) {
    assert.equal(reconcileCoverage({ ...base, ...override }).inventoryState, "unverified");
  }
  assert.equal(reconcileCoverage({ ...base, importedOrderIds: [] , expectedOrderIds: [] }).inventoryState, "matched");
  assert.throws(() => reconcileCoverage({ ...base, startDate: "2026-02-30" }), /valid ISO dates/);
  assert.throws(() => reconcileCoverage({ ...base, startDate: "2026-12-01", endDate: "2026-11-26" }), /must not follow/);
  assert.throws(() => reconcileCoverage({ ...base, sourceAccountId: "alice@example.test" }), /source account/);
  assert.throws(() => reconcileCoverage({ ...base, expectedOrderIds: ["order id with spaces"] }), /opaque order IDs/);
  assert.throws(() => reconcileCoverage({ ...base, unresolvedImportedCount: -1 }), /nonnegative safe integers/);
});
