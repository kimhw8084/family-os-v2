import test from "node:test";
import assert from "node:assert/strict";
import {
  closureSafety,
  confirmRefundAllocation,
  createReturnIntent,
  deduplicatePurchaseEvents,
  proposeRefundMatches,
  projectBonusImpact,
  forecastBonusReturnImpact,
  projectRefundToBonusPosting,
  purchaseRefundProjectionEvent,
  reconcileRefunds,
  returnCompletion,
} from "../../packages/modules/purchases/index.ts";
import { computeBonusProgress } from "../../packages/modules/wallet/src/bonus.ts";

const USD = "USD";
const expectation = (id, amount, overrides = {}) => ({
  id, returnAllocationId: `allocation-${id}`, itemUnitIds: [`unit-${id}`], tenderId: `tender-${id}`,
  merchantReturnId: `return-${id}`, tenderKind: "cash_card", expectedGrossMinor: amount,
  confirmedDeductionMinor: 0, currency: USD, processingDeadline: null, evidenceIds: [`expect-${id}`],
  ...overrides,
});
const observation = (id, amount, overrides = {}) => ({
  id, sourceId: "bank-import", sourceAccountId: "account-a", sourceTransactionId: `tx-${id}`,
  merchantOrderId: "order-1", merchantReturnId: "return-r1", tenderId: "tender-r1",
  kind: "financial_posted", amountMinor: amount, currency: USD,
  occurredAt: "2026-11-20T12:00:00Z", reversalOfObservationId: null, evidenceId: `evidence-${id}`,
  ...overrides,
});
const allocation = (id, obsId, expId, amount, overrides = {}) => ({
  id, observationId: obsId, expectationId: expId, amountMinor: amount, currency: USD,
  evidenceId: `match-${id}`, confirmedByOwner: true, matchBasis: "owner_confirmed", ...overrides,
});

test("PR126, PR128, PR130, PR134, PR135: posted refunds remain separate from merchant notice and partial balance", () => {
  const expected = expectation("r1", 10_000);
  const merchantNotice = observation("issued", 10_000, { kind: "merchant_issued", sourceId: "merchant-email", merchantReturnId: "return-r1", tenderId: null });
  const posted = observation("posted", 8_000);
  const partial = reconcileRefunds([expected], [merchantNotice, posted], [allocation("a1", "posted", "r1", 8_000)]).expectations[0];
  assert.deepEqual({ state: partial.state, expected: partial.expectedNetMinor, received: partial.postedNetMinor, unresolved: partial.unresolvedMinor, gain: partial.incrementalGainMinor }, {
    state: "partial", expected: 10_000, received: 8_000, unresolved: 2_000, gain: 0,
  });
  assert.equal(reconcileRefunds([expected], [merchantNotice], []).expectations[0].state, "issued_not_posted");
  const pending = observation("pending", 10_000, { kind: "pending_financial", sourceId: "bank-pending", sourceAccountId: "account-a" });
  assert.equal(reconcileRefunds([expected], [pending], []).expectations[0].state, "pending");
  const disputed = observation("disputed", 10_000, { kind: "disputed", sourceId: "bank-dispute", sourceAccountId: "account-a" });
  assert.equal(reconcileRefunds([expected], [disputed], []).expectations[0].state, "disputed");

  const missing = reconcileRefunds([expected], [], []).expectations[0];
  assert.deepEqual({ state: missing.state, unresolved: missing.unresolvedMinor }, { state: "not_received", unresolved: 10_000 });
  const overpostedObservation = observation("overposted", 11_000);
  const overposted = reconcileRefunds([expected], [overpostedObservation], [allocation("overposted-allocation", overpostedObservation.id, expected.id, 11_000)]).expectations[0];
  assert.deepEqual({ state: overposted.state, over: overposted.overPostedMinor, received: overposted.postedNetMinor }, { state: "overposted", over: 1_000, received: 11_000 });
  const unconfirmed = reconcileRefunds([expected], [posted], [allocation("unconfirmed-allocation", "posted", "r1", 8_000, { confirmedByOwner: false })]);
  assert.equal(unconfirmed.expectations[0].state, "disputed");
  assert.equal(unconfirmed.cashPrincipalPostedMinor, 0);
  const unknown = reconcileRefunds([expectation("unknown", null)], [], []).expectations[0];
  assert.deepEqual({ state: unknown.state, unresolved: unknown.unresolvedMinor }, { state: "unknown_expected", unresolved: null });
});

test("PR127 and PR151 a verified deduction changes expected net, while known cash/noncash components stay separate", () => {
  const card = expectation("card", 8_000, { confirmedDeductionMinor: 0 });
  const credit = expectation("credit", 4_000, { tenderId: "store-credit", merchantReturnId: "return-r2", tenderKind: "store_credit" });
  const posted = [
    observation("card-posted", 6_000, { merchantReturnId: "return-card", tenderId: "tender-card" }),
    observation("credit-posted", 3_000, { merchantReturnId: "return-credit", tenderId: "store-credit" }),
  ];
  const expectedCard = { ...card, merchantReturnId: "return-card", tenderId: "tender-card", confirmedDeductionMinor: 2_000 };
  const result = reconcileRefunds([expectedCard, credit], posted, [
    allocation("cash-allocation", "card-posted", "card", 6_000),
    allocation("credit-allocation", "credit-posted", "credit", 3_000),
  ]);
  assert.deepEqual({ cash: result.cashPrincipalPostedMinor, noncash: result.nonCashPrincipalPostedMinor, unresolved: result.unresolvedKnownMinor, fee: result.confirmedFeesMinor }, {
    cash: 6_000, noncash: 3_000, unresolved: 1_000, fee: 2_000,
  });
  assert.equal(result.expectations.find((item) => item.expectationId === "card").expectedNetMinor, 6_000);
  assert.throws(() => confirmRefundAllocation(allocation("bad", "card-posted", "card", 1, { confirmedByOwner: false, evidenceId: "" }), expectedCard, posted[0]), /owner confirmation and evidence/);
});

test("PR131 and PR134 support split observations, reject duplicate source transactions and over-allocation", () => {
  const expected = expectation("r1", 10_000);
  const first = observation("part-1", 4_000);
  const second = observation("part-2", 6_000, { sourceTransactionId: "tx-second" });
  const split = reconcileRefunds([expected], [first, second], [
    allocation("a1", first.id, expected.id, 4_000), allocation("a2", second.id, expected.id, 6_000),
  ]);
  assert.equal(split.expectations[0].state, "reconciled");
  assert.equal(split.cashPrincipalPostedMinor, 10_000);

  const shared = observation("shared", 10_000);
  const multiItem = reconcileRefunds([expectation("item-a", 6_000), expectation("item-b", 4_000)], [shared], [
    allocation("shared-a", shared.id, "item-a", 6_000), allocation("shared-b", shared.id, "item-b", 4_000),
  ]);
  assert.deepEqual(multiItem.expectations.map((item) => item.state), ["reconciled", "reconciled"]);
  assert.equal(multiItem.cashPrincipalPostedMinor, 10_000);

  const duplicateA = observation("duplicate-a", 6_000, { sourceTransactionId: "duplicate-tx" });
  const duplicateB = observation("duplicate-b", 6_000, { sourceTransactionId: "duplicate-tx" });
  const duplicate = reconcileRefunds([expected], [duplicateA, duplicateB], [
    allocation("duplicate-match-a", duplicateA.id, expected.id, 6_000), allocation("duplicate-match-b", duplicateB.id, expected.id, 6_000),
  ]);
  assert.equal(duplicate.duplicateSourceTransactions.length, 1);
  assert.equal(duplicate.expectations[0].state, "disputed");
  assert.equal(duplicate.cashPrincipalPostedMinor, 0);

  const tooLarge = reconcileRefunds([expected, expectation("r2", 2_000)], [observation("one-post", 10_000)], [
    allocation("too-much-a", "one-post", "r1", 7_000), allocation("too-much-b", "one-post", "r2", 4_000),
  ]);
  assert.equal(tooLarge.expectations.every((item) => item.state === "disputed"), true);
  assert.equal(tooLarge.cashPrincipalPostedMinor, 0);

  const duplicatePair = reconcileRefunds([expected], [observation("one-refund", 10_000)], [
    allocation("same-pair-1", "one-refund", "r1", 4_000), allocation("same-pair-2", "one-refund", "r1", 4_000),
  ]);
  assert.equal(duplicatePair.expectations[0].state, "disputed");
  assert.equal(duplicatePair.cashPrincipalPostedMinor, 0);
});

test("PR132, PR133 and PR149 an advance refund is posted before physical completion, then reversal reopens it", () => {
  const expected = expectation("r1", 10_000);
  const posted = observation("advance", 10_000);
  const withAdvance = reconcileRefunds([expected], [posted], [allocation("advance-allocation", "advance", "r1", 10_000)]);
  assert.equal(withAdvance.expectations[0].state, "reconciled");
  assert.equal(returnCompletion({ packages: [{ id: "p1", active: true, progress: "unprepared" }], refundsResolved: true, replacementResolved: true, ownerAcceptedDiscrepancyReason: null }).complete, false);

  const reversal = observation("reversal", 10_000, { sourceTransactionId: "tx-reversal", kind: "reversed", reversalOfObservationId: "advance" });
  const reopened = reconcileRefunds([expected], [posted, reversal], [allocation("advance-allocation", "advance", "r1", 10_000)]);
  assert.deepEqual({ state: reopened.expectations[0].state, posted: reopened.expectations[0].postedNetMinor, unresolved: reopened.expectations[0].unresolvedMinor }, {
    state: "reversed", posted: 0, unresolved: 10_000,
  });
  const partialReversal = observation("partial-reversal", 5_000, { sourceTransactionId: "tx-partial-reversal", kind: "reversed", reversalOfObservationId: "advance" });
  const disputed = reconcileRefunds([expected], [posted, partialReversal], [allocation("advance-allocation", "advance", "r1", 10_000)]);
  assert.equal(disputed.expectations[0].state, "disputed");
  assert.equal(disputed.cashPrincipalPostedMinor, 0);
});

test("Refund matching proposes evidence-based candidates without auto-confirmation", () => {
  const expected = expectation("r1", 10_000);
  const candidate = observation("bank", 10_000, { sourceTransactionId: "bank-tx" });
  const matches = proposeRefundMatches([expected], [candidate], new Map([["r1", { merchantOrderId: "order-1", merchantReturnId: "return-r1", sourceTransactionId: "bank-tx" }]]));
  assert.equal(matches.length, 1);
  assert.equal(matches[0].confidence, "exact_reference");
  assert.equal(matches[0].autoConfirm, false);
});

test("CX005 and CX006 independent $6,150 minus $350 oracle; return forecast does not change confirmed spend", () => {
  const exp = expectation("bonus-refund", 35_000, { merchantReturnId: "return-bonus", tenderId: "tender-bonus" });
  const posted = observation("bonus-posted", 35_000, { merchantReturnId: "return-bonus", tenderId: "tender-bonus" });
  const confirmed = projectBonusImpact({
    verifiedEligiblePostedSpendMinor: 615_000, thresholdMinor: 600_000, currency: USD,
    purchaseRefundExpectationIds: [exp.id], returnIntentExpectedMinor: null,
    expectations: [exp], observations: [posted], allocations: [allocation("bonus-match", posted.id, exp.id, 35_000)],
    issuerRefundTreatments: { [exp.id]: "confirmed_eligible" },
  });
  assert.deepEqual({ spend: confirmed.confirmedEligibleSpendMinor, refund: confirmed.confirmedRefundAdjustmentMinor, adjusted: confirmed.confirmedAdjustedSpendMinor, shortfall: confirmed.confirmedShortfallMinor, gain: confirmed.externalActionSuggested }, {
    spend: 615_000, refund: 35_000, adjusted: 580_000, shortfall: 20_000, gain: false,
  });
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.unresolvedRefundTreatmentMinor, 0);
  const unknownTreatment = projectBonusImpact({
    verifiedEligiblePostedSpendMinor: 615_000, thresholdMinor: 600_000, currency: USD,
    purchaseRefundExpectationIds: [exp.id], returnIntentExpectedMinor: null,
    expectations: [exp], observations: [posted], allocations: [allocation("bonus-match-unknown", posted.id, exp.id, 35_000)],
  });
  assert.equal(unknownTreatment.confirmedAdjustedSpendMinor, 615_000, "posted principal never reduces qualifying spend without explicit issuer treatment");
  assert.equal(unknownTreatment.unresolvedRefundTreatmentMinor, 35_000);
  assert.equal(unknownTreatment.status, "unknown_refund_allocation");
  const forecastOnly = projectBonusImpact({
    verifiedEligiblePostedSpendMinor: 615_000, thresholdMinor: 600_000, currency: USD,
    purchaseRefundExpectationIds: [exp.id], returnIntentExpectedMinor: 35_000,
    expectations: [exp], observations: [], allocations: [],
  });
  assert.equal(forecastOnly.confirmedAdjustedSpendMinor, 615_000);
  assert.equal(forecastOnly.confirmedRefundAdjustmentMinor, 0);
  assert.equal(forecastOnly.projectedRefundExposureMinor, 35_000);
  assert.equal(forecastOnly.projectedSpendIfReturnQualifiesMinor, 580_000);
  assert.equal(forecastOnly.projectedShortfallIfReturnQualifiesMinor, 20_000);
  assert.equal(forecastOnly.externalActionSuggested, false);
});

test("CX006 / CX007: a return forecast is conditional, explicit about unknown eligibility, and does not change confirmed bonus spend", () => {
  const forecast = forecastBonusReturnImpact({
    confirmedSpendMinor: 615_000, thresholdMinor: 600_000, expectedNetRefundMinor: 35_000,
    postedNetRefundMinor: 0, originalPurchaseMinor: 615_000, purchaseCurrency: USD, refundCurrency: USD,
  });
  assert.deepEqual(forecast, {
    state: "conditional", confirmedSpendMinor: 615_000, thresholdMinor: 600_000,
    expectedUnpostedRefundMinor: 35_000, spendIfRemainingRefundQualifiesMinor: 580_000,
    shortfallIfRemainingRefundQualifiesMinor: 20_000, issuerEligibility: "unknown",
    sourceState: "owner_reported_return_expectation", externalActionSuggested: false, returnBlocked: false,
  });
  assert.deepEqual(forecastBonusReturnImpact({
    confirmedSpendMinor: 615_000, thresholdMinor: 600_000, expectedNetRefundMinor: null,
    postedNetRefundMinor: 0, originalPurchaseMinor: 615_000, purchaseCurrency: USD, refundCurrency: USD,
  }), {
    state: "unknown", confirmedSpendMinor: 615_000, thresholdMinor: 600_000,
    expectedUnpostedRefundMinor: null, spendIfRemainingRefundQualifiesMinor: null,
    shortfallIfRemainingRefundQualifiesMinor: null, issuerEligibility: "unknown",
    sourceState: "owner_reported_return_expectation", externalActionSuggested: false, returnBlocked: false,
  });
  assert.equal(forecastBonusReturnImpact({
    confirmedSpendMinor: 615_000, thresholdMinor: 600_000, expectedNetRefundMinor: 35_000,
    postedNetRefundMinor: 0, originalPurchaseMinor: 615_000, purchaseCurrency: USD, refundCurrency: "EUR",
  }).state, "unknown", "currency mismatch cannot produce a forecast without an evidenced conversion");
});

test("CX005 — owner-evidence refund projection targets only the linked eligible bonus purchase and preserves principal as negative activity", () => {
  const linkedExpectation = expectation("linked-refund", 35_000, { originalPurchaseActivityRef: "wallet-bonus-posting-original" });
  const posted = observation("linked-refund-observation", 35_000, {
    merchantReturnId: "return-linked-refund", tenderId: "tender-linked-refund", occurredOn: "2026-05-10", evidenceId: "refund-source-artifact",
  });
  const allocationRow = allocation("linked-refund-allocation", posted.id, linkedExpectation.id, 35_000, {
    evidenceId: "refund-allocation-artifact", confirmedByOwner: true,
  });
  const originalPurchase = {
    recordRef: "wallet-bonus-posting-original", ownerId: "owner-1", bonusContractRef: "wallet-bonus-contract-a",
    sourceIdentity: "issuer-purchase-txn-6150", amountMinor: 615_000, currency: USD,
    date: "2026-05-01", posting: "posted", eligibility: "confirmed_eligible",
  };
  const projected = projectRefundToBonusPosting({
    refundOwnerId: "owner-1", walletOwnerId: "owner-1", expectation: linkedExpectation, observation: posted,
    allocation: allocationRow, originalPurchase,
    evidence: { artifactRef: "refund-allocation-artifact", ownerId: "owner-1", clean: true },
    issuerRefundTreatment: "confirmed_eligible",
  });
  assert.equal(projected.bonusContractRef, "wallet-bonus-contract-a");
  assert.deepEqual({ amountMinor: projected.activity.amountMinor, original: projected.activity.originalPurchaseIdentity,
    originalRef: projected.activity.originalPurchaseActivityRef, evidence: projected.activity.refundEvidenceRef }, {
    amountMinor: -35_000, original: "issuer-purchase-txn-6150", originalRef: originalPurchase.recordRef, evidence: "refund-allocation-artifact",
  });
  const bonusContract = { id: projected.bonusContractRef, currency: USD, thresholdMinor: 600_000, startsOn: "2026-01-01", endsOn: "2026-12-31", status: "confirmed", provenance: { sourceId: "issuer-terms", evidenceRef: "terms-artifact", capturedAt: "2026-05-01T00:00:00Z", asOf: "2026-05-10", effectiveFrom: "2026-01-01", effectiveTo: null, verifiedAt: "2026-05-10", policyVersion: "terms-1" } };
  const progress = computeBonusProgress({
    contract: bonusContract,
    activity: [
      { sourceIdentity: originalPurchase.sourceIdentity, date: originalPurchase.date, amountMinor: originalPurchase.amountMinor, currency: USD, kind: "purchase", posting: "posted", eligibility: "confirmed_eligible" },
      projected.activity,
    ],
  });
  assert.equal(progress.confirmedSpend.minor, 580_000);
  assert.equal(progress.remainingConfirmed.minor, 20_000);
  const unknownTreatment = projectRefundToBonusPosting({
    refundOwnerId: "owner-1", walletOwnerId: "owner-1", expectation: linkedExpectation, observation: posted,
    allocation: allocationRow, originalPurchase,
    evidence: { artifactRef: "refund-allocation-artifact", ownerId: "owner-1", clean: true }, issuerRefundTreatment: "unknown",
  });
  const unresolved = computeBonusProgress({
    contract: bonusContract,
    activity: [
      { sourceIdentity: originalPurchase.sourceIdentity, date: originalPurchase.date, amountMinor: originalPurchase.amountMinor, currency: USD, kind: "purchase", posting: "posted", eligibility: "confirmed_eligible" },
      unknownTreatment.activity,
    ],
  });
  assert.equal(unresolved.confirmedSpend.minor, 615_000, "unknown issuer refund treatment does not reduce confirmed spend");
  assert.equal(unresolved.unresolvedActivityMinor, 35_000);
  assert.throws(() => projectRefundToBonusPosting({
    refundOwnerId: "owner-1", walletOwnerId: "owner-1", expectation: linkedExpectation, observation: posted,
    allocation: allocationRow, originalPurchase: { ...originalPurchase, recordRef: "wallet-bonus-posting-unrelated" },
    evidence: { artifactRef: "refund-allocation-artifact", ownerId: "owner-1", clean: true }, issuerRefundTreatment: "confirmed_eligible",
  }), /exact original/);
  assert.throws(() => projectRefundToBonusPosting({
    refundOwnerId: "owner-1", walletOwnerId: "owner-1", expectation: linkedExpectation, observation: posted,
    allocation: allocationRow, originalPurchase,
    evidence: { artifactRef: "refund-allocation-artifact", ownerId: "another-owner", clean: true }, issuerRefundTreatment: "confirmed_eligible",
  }), /owner scope/);
});

test("CX008 a bonus shortfall never blocks a legitimate owner return intent", () => {
  const decision = { unitId: "unit-1", itemId: "item-1", ownerId: "member-a", state: "undecided", version: 1, decidedAt: null, reason: null, sourceEvidenceId: null };
  const intent = createReturnIntent({
    id: "return-intent", ownerId: "member-a", unitIds: ["unit-1"], decisions: [decision], expectedVersions: { "unit-1": 1 },
    reason: "unwanted", desiredOutcome: "refund", createdAt: "2026-11-26T14:00:00Z", confirmAmbiguous: false,
  }, new Set());
  assert.equal(intent.intent.state, "intent");
  assert.equal(intent.intent.externalActionSubmitted, false);
});

test("CX011 closure review exposes unresolved obligations and never assumes forfeiture", () => {
  assert.deepEqual(closureSafety({ activeAuthorizations: 1, openPackages: 1, unresolvedRefunds: 1, openDisputes: 0, closedCardHasRefund: true }), {
    safeToProceedToOwnerReview: false,
    blockers: ["active_return_authorizations", "physical_return_obligations", "unresolved_refunds", "refund_to_closed_or_changed_card_requires_follow_up"],
    automaticClosure: false, refundForfeitureAssumed: false,
  });
});

test("CX003 purchase event replay is idempotent and its projection carries references, not principal", () => {
  const event = { eventId: "refund-event-1", type: "refund.posted", householdId: "household-1", subjectRef: "order-1", occurredAt: "2026-11-20T12:00:00Z", recordedAt: "2026-11-20T12:01:00Z", sourceRef: "source-transaction-ref", correlationId: "correlation-1", causationId: "cause-1", payload: { amountMinor: 10_000 } };
  const replay = deduplicatePurchaseEvents([event, event], new Set());
  assert.equal(replay.fresh.length, 1);
  assert.deepEqual(replay.duplicates, ["refund-event-1"]);
  const projection = purchaseRefundProjectionEvent(event);
  assert.equal(projection.eventId, event.eventId);
  assert.equal("amountMinor" in projection.payload, false);
  assert.throws(() => purchaseRefundProjectionEvent({ ...event, type: "return.intent_created" }), /Only owner-confirmed allocation, posted, or reversed/);
  const ownerAllocationEvent = {
    ...event,
    type: "purchases.refund.allocation_confirmed",
    sourceRef: "private-evidence-reference",
    payload: { allocation_ref: "refund-allocation-ref", expectation_ref: "refund-expectation-ref", refund_state: "allocated", evidence_status: "owner_asserted" },
  };
  const allocationProjection = purchaseRefundProjectionEvent(ownerAllocationEvent);
  assert.equal(allocationProjection.payload.phase, "owner_allocation_confirmed");
  assert.equal(allocationProjection.payload.allocationRef, "refund-allocation-ref");
  assert.equal(allocationProjection.payload.expectationRef, "refund-expectation-ref");
  assert.equal(allocationProjection.payload.evidenceStatus, "owner_asserted");
  assert.equal("amountMinor" in allocationProjection.payload, false);
  assert.throws(() => purchaseRefundProjectionEvent({ ...ownerAllocationEvent, payload: { refund_state: "allocated" } }), /missing its private references/);
});
