import test from "node:test";
import assert from "node:assert/strict";
import { currentBenefitBalance } from "../../packages/modules/wallet/src/benefits.ts";
import { computeBonusProgress } from "../../packages/modules/wallet/src/bonus.ts";
import { benefitPeriod } from "../../packages/modules/wallet/src/dates.ts";
import { confirmed, unknown } from "../../packages/modules/wallet/src/provenance.ts";

const proof = {
  sourceId: "fixture:issuer-terms",
  evidenceRef: "fixture://wallet/terms-v1",
  capturedAt: "2026-11-26T12:00:00Z",
  asOf: "2026-11-26",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  verifiedAt: "2026-11-26",
  policyVersion: "fixture-1",
};

const contract = { id: "bonus-fixture", currency: "USD", thresholdMinor: 600000, startsOn: "2026-01-01", endsOn: "2026-12-31", status: "confirmed", provenance: proof };

test("W-T-R067: missing bonus terms remain unknown instead of becoming a zero-dollar offer", () => {
  const result = computeBonusProgress({ contract: { ...contract, status: "unknown", provenance: null, thresholdMinor: null }, activity: [] });
  assert.equal(result.status, "unknown");
  assert.equal(result.threshold, null);
  assert.equal(result.confirmedSpend, null);
  assert.equal(result.pendingSpend, null);
});

test("W-T-R068: exact threshold and minimum spend are minor-unit values", () => {
  const result = computeBonusProgress({ contract, activity: [{ sourceIdentity: "txn-1", date: "2026-02-10", amountMinor: 600000, currency: "USD", kind: "purchase", posting: "posted", eligibility: "confirmed_eligible" }] });
  assert.equal(result.status, "threshold_reached");
  assert.equal(result.threshold.minor, 600000);
  assert.equal(result.remainingConfirmed.minor, 0);
});

test("W-T-R070: eligible progress counts only posted, confirmed transactions", () => {
  const result = computeBonusProgress({ contract, activity: [
    { sourceIdentity: "posted", date: "2026-03-01", amountMinor: 120000, currency: "USD", kind: "purchase", posting: "posted", eligibility: "confirmed_eligible" },
    { sourceIdentity: "ineligible", date: "2026-03-02", amountMinor: 50000, currency: "USD", kind: "purchase", posting: "posted", eligibility: "confirmed_ineligible" },
  ] });
  assert.equal(result.confirmedSpend.minor, 120000);
  assert.equal(result.remainingConfirmed.minor, 480000);
});

test("W-T-R070: a qualifying-looking purchase without a date is unresolved, not confirmed spend", () => {
  const result = computeBonusProgress({ contract, activity: [
    { sourceIdentity: "undated", date: null, amountMinor: 50000, currency: "USD", kind: "purchase", posting: "posted", eligibility: "confirmed_eligible" },
  ] });
  assert.equal(result.confirmedSpend.minor, 0);
  assert.equal(result.unresolvedActivityMinor, 50000);
});

test("W-T-R071: fees and cash advances never qualify under a purchase-only offer", () => {
  const result = computeBonusProgress({ contract, activity: [
    { sourceIdentity: "fee", date: "2026-03-01", amountMinor: 10000, currency: "USD", kind: "fee", posting: "posted", eligibility: "confirmed_eligible" },
    { sourceIdentity: "cash-advance", date: "2026-03-02", amountMinor: 50000, currency: "USD", kind: "cash_advance", posting: "posted", eligibility: "confirmed_eligible" },
  ] });
  assert.equal(result.confirmedSpend.minor, 0);
});

test("W-T-R075: pending spend remains separate from confirmed progress", () => {
  const result = computeBonusProgress({ contract, activity: [
    { sourceIdentity: "posted", date: "2026-04-01", amountMinor: 300000, currency: "USD", kind: "purchase", posting: "posted", eligibility: "confirmed_eligible" },
    { sourceIdentity: "pending", date: "2026-04-02", amountMinor: 100000, currency: "USD", kind: "purchase", posting: "pending", eligibility: "confirmed_eligible" },
  ] });
  assert.equal(result.confirmedSpend.minor, 300000);
  assert.equal(result.pendingSpend.minor, 100000);
  assert.equal(result.remainingConfirmed.minor, 300000);
});

test("W-T-R081: posted refunds reduce confirmed bonus spend; planned returns only change the projection", () => {
  const activity = [
    { sourceIdentity: "purchase-total", date: "2026-05-01", amountMinor: 615000, currency: "USD", kind: "purchase", posting: "posted", eligibility: "confirmed_eligible" },
    { sourceIdentity: "refund-1", date: "2026-05-10", amountMinor: -35000, currency: "USD", kind: "refund", posting: "posted", eligibility: "confirmed_eligible", originalPurchaseIdentity: "purchase-total" },
  ];
  const confirmedResult = computeBonusProgress({ contract, activity });
  assert.equal(confirmedResult.confirmedSpend.minor, 580000);
  assert.equal(confirmedResult.remainingConfirmed.minor, 20000);
  assert.equal(confirmedResult.projectedShortfall.minor, 20000);
  const projected = computeBonusProgress({ contract, activity, plannedReturns: [{ id: "intent-1", amount: { minor: 10000, currency: "USD" }, state: "planned" }] });
  assert.equal(projected.confirmedSpend.minor, 580000);
  assert.equal(projected.projectedSpendAfterPlannedReturns.minor, 570000);
  assert.equal(projected.projectedShortfall.minor, 30000);
  assert.throws(() => computeBonusProgress({ contract, activity: [...activity, { sourceIdentity: "bad-refund", date: "2026-05-11", amountMinor: 100, currency: "USD", kind: "refund", posting: "posted", eligibility: "confirmed_eligible" }] }), /refunds must reduce/);
});

test("W-T-R081: same source event is idempotent and conflicting duplicates are rejected", () => {
  const row = { sourceIdentity: "purchase-1", date: "2026-06-01", amountMinor: 10000, currency: "USD", kind: "purchase", posting: "posted", eligibility: "confirmed_eligible" };
  assert.equal(computeBonusProgress({ contract, activity: [row, { ...row }] }).confirmedSpend.minor, 10000);
  assert.throws(() => computeBonusProgress({ contract, activity: [row, { ...row, amountMinor: 12000 }] }), /Conflicting duplicate/);
});

function benefitRule(overrides = {}) {
  return {
    id: "monthly-credit", accountId: "account-1", currency: "USD", capMinor: 10000,
    cadence: "monthly", timezone: "America/Chicago", anniversaryAnchor: null,
    effectiveFrom: "2026-01-01", effectiveTo: null, scope: "account", enrollmentRequired: false,
    status: "confirmed", provenance: proof, ...overrides,
  };
}

test("W-T-R101: missing or stale cap and cadence never become an available credit", () => {
  const missing = currentBenefitBalance({ rule: benefitRule({ capMinor: null, status: "unknown", provenance: null }), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [] });
  assert.equal(missing.status, "unknown");
  assert.equal(missing.confirmedRemaining, null);
  const noCadence = currentBenefitBalance({ rule: benefitRule({ cadence: null }), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [] });
  assert.equal(noCadence.status, "unknown");
});

test("W-T-R101: current month cap and partial consumption use a calendar date window", () => {
  const result = currentBenefitBalance({
    rule: benefitRule(), asOf: "2026-01-15", enrollment: confirmed(true, proof),
    uses: [
      { eventIdentity: "use-a", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-01", date: "2026-01-02", amountMinor: 6000, currency: "USD", subjectMemberId: "member-a", posting: "posted", evidence: "confirmed" },
      { eventIdentity: "use-b", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-01", date: "2026-01-03", amountMinor: 4000, currency: "USD", subjectMemberId: "member-a", posting: "posted", evidence: "confirmed" },
    ],
  });
  assert.equal(result.period.start, "2026-01-01");
  assert.equal(result.period.end, "2026-01-31");
  assert.equal(result.confirmedUsed.minor, 10000);
  assert.equal(result.confirmedRemaining.minor, 0);
  assert.equal(result.status, "consumed");
});

test("W-T-R101: quarterly, semiannual, and calendar-year benefit periods use their exact calendar boundaries", () => {
  const common = { asOf: "2026-04-15", timezone: "America/Chicago" };
  const quarterly = benefitPeriod({ ...common, cadence: "quarterly" });
  const semiannual = benefitPeriod({ ...common, cadence: "semiannual" });
  const annual = benefitPeriod({ ...common, cadence: "calendar_annual" });
  assert.deepEqual([quarterly.period.start, quarterly.period.end, quarterly.period.key], ["2026-04-01", "2026-06-30", "2026-Q2"]);
  assert.deepEqual([semiannual.period.start, semiannual.period.end, semiannual.period.key], ["2026-01-01", "2026-06-30", "2026-H1"]);
  assert.deepEqual([annual.period.start, annual.period.end, annual.period.key], ["2026-01-01", "2026-12-31", "2026"]);
});

test("W-T-R102: anniversary periods use the real account anchor and preserve date-only boundaries", () => {
  const before = currentBenefitBalance({ rule: benefitRule({ cadence: "anniversary", anniversaryAnchor: "2020-02-29" }), asOf: "2026-02-27", enrollment: confirmed(true, proof), uses: [] });
  const onDate = currentBenefitBalance({ rule: benefitRule({ cadence: "anniversary", anniversaryAnchor: "2020-02-29" }), asOf: "2026-02-28", enrollment: confirmed(true, proof), uses: [] });
  assert.equal(before.period.start, "2025-02-28");
  assert.equal(before.period.end, "2026-02-27");
  assert.equal(onDate.period.start, "2026-02-28");
  assert.equal(onDate.period.end, "2027-02-27");
  const missingAnchor = currentBenefitBalance({ rule: benefitRule({ cadence: "anniversary" }), asOf: "2026-02-28", enrollment: confirmed(true, proof), uses: [] });
  assert.equal(missingAnchor.status, "unknown");
});

test("W-T-R122: account-shared and member-specific allowances use different ownership scopes", () => {
  const uses = [{ eventIdentity: "shared-use", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-11", date: "2026-11-10", amountMinor: 2500, currency: "USD", subjectMemberId: "member-a", posting: "posted", evidence: "confirmed" }];
  const shared = currentBenefitBalance({ rule: benefitRule({ scope: "account" }), asOf: "2026-11-12", memberId: "member-b", enrollment: confirmed(true, proof), uses });
  const perMember = currentBenefitBalance({ rule: benefitRule({ scope: "eligible_party" }), asOf: "2026-11-12", memberId: "member-b", enrollment: confirmed(true, proof), uses });
  assert.equal(shared.confirmedUsed.minor, 2500);
  assert.equal(perMember.confirmedUsed.minor, 0);
});

test("W-T-R130: benefit use requires source-backed terms and does not imply eligibility from spend", () => {
  const result = currentBenefitBalance({ rule: benefitRule({ status: "estimated", provenance: null }), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [] });
  assert.equal(result.status, "unknown");
  assert.equal(result.reason, "Benefit allowance or source terms are not confirmed");
});

test("W-T-R133: partial use, pending use, and unknown evidence remain distinct", () => {
  const result = currentBenefitBalance({ rule: benefitRule(), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [
    { eventIdentity: "used", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-11", date: "2026-11-02", amountMinor: 6000, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "confirmed" },
    { eventIdentity: "pending", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-11", date: "2026-11-03", amountMinor: 2000, currency: "USD", subjectMemberId: null, posting: "pending", evidence: "confirmed" },
    { eventIdentity: "uncertain", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-11", date: "2026-11-04", amountMinor: 1000, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "unknown" },
    { eventIdentity: "undated", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-11", date: null, amountMinor: 500, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "confirmed" },
  ] });
  assert.equal(result.confirmedUsed.minor, 6000);
  assert.equal(result.pendingUsed.minor, 2000);
  assert.equal(result.unresolvedUsage.minor, 1500);
  assert.equal(result.confirmedRemaining.minor, 4000);
  assert.equal(result.expectedRemainingAfterPending.minor, 2000);
});

test("W-T-R136: repeated source credit is deduplicated and a conflicting retry fails", () => {
  const row = { eventIdentity: "same-bank-credit", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-11", date: "2026-11-04", amountMinor: 3500, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "confirmed" };
  const result = currentBenefitBalance({ rule: benefitRule(), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [row, { ...row }] });
  assert.equal(result.confirmedUsed.minor, 3500);
  assert.throws(() => currentBenefitBalance({ rule: benefitRule(), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [row, { ...row, amountMinor: 4500 }] }), /Conflicting duplicate/);
});

test("W-T-R143: a confirmed credit reversal appends a negative usage event and restores allowance", () => {
  const original = { eventIdentity: "credit-used", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-11", date: "2026-11-04", amountMinor: 6000, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "confirmed" };
  const reversal = { ...original, eventIdentity: "credit-reversed", date: "2026-11-10", amountMinor: -2500, reversalOf: "credit-used" };
  const result = currentBenefitBalance({ rule: benefitRule(), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [original, reversal] });
  assert.equal(result.confirmedUsed.minor, 3500);
  assert.equal(result.confirmedRemaining.minor, 6500);
  const acrossPeriods = { ...reversal, date: "2026-12-01", periodKey: "2026-12" };
  assert.throws(() => currentBenefitBalance({ rule: benefitRule(), asOf: "2026-12-12", enrollment: confirmed(true, proof), uses: [original, acrossPeriods] }), /same allowance period/);
  assert.throws(() => currentBenefitBalance({ rule: benefitRule(), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [{ ...original, amountMinor: -10 }] }), /negative use requires/);
});

test("W-T-R146: primary and AU copies of one statement credit count once", () => {
  const row = { eventIdentity: "issuer-credit-55", accountId: "account-1", benefitId: "monthly-credit", periodKey: "2026-11", date: "2026-11-04", amountMinor: 5000, currency: "USD", subjectMemberId: "member-primary", posting: "posted", evidence: "confirmed" };
  const duplicate = { ...row, subjectMemberId: "member-au" };
  const result = currentBenefitBalance({ rule: benefitRule({ scope: "account" }), asOf: "2026-11-12", enrollment: confirmed(true, proof), uses: [row, duplicate] });
  assert.equal(result.confirmedUsed.minor, 5000);
});

