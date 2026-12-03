import test from "node:test";
import assert from "node:assert/strict";
import { summarizeLedger } from "../../packages/modules/wallet/src/ledger.ts";
import { currentBenefitBalance } from "../../packages/modules/wallet/src/benefits.ts";
import { evaluateVelocityEligibility } from "../../packages/modules/wallet/src/eligibility.ts";
import { realizedCentsPerPoint } from "../../packages/modules/wallet/src/rewards.ts";

const proof = {
  sourceId: "synthetic-independent-oracle",
  evidenceRef: "fixture://financial-oracle/source",
  capturedAt: "2026-11-27T12:00:00.000Z",
  asOf: "2026-11-27",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  verifiedAt: "2026-11-27",
  policyVersion: "oracle-fixture-v1",
};

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

test("Q2: exact ledger totals match an independent integer oracle over 2,000 generated events", () => {
  const random = seededRandom(0x4f534632);
  const kinds = [
    "cash_bonus", "actual_statement_credit", "realized_redemption", "realized_saving", "claim_recovery",
    "annual_fee", "interest", "late_fee", "incremental_cost", "purchase_principal", "refund_principal",
    "noncash_credit", "unredeemed_reward_estimate", "avoided_loss_estimate", "cashback_inventory", "transfer_inventory",
  ];
  const gains = new Set(["cash_bonus", "actual_statement_credit", "realized_redemption", "realized_saving", "claim_recovery"]);
  const costs = new Set(["annual_fee", "interest", "late_fee", "incremental_cost"]);
  const notCashFlow = new Set(["noncash_credit", "unredeemed_reward_estimate", "avoided_loss_estimate", "cashback_inventory", "transfer_inventory"]);
  const entries = [];
  for (let index = 0; index < 2_000; index += 1) {
    const kind = kinds[Math.floor(random() * kinds.length)];
    const magnitude = 1 + Math.floor(random() * 100_000);
    const amountMinor = costs.has(kind) ? -magnitude : magnitude;
    const statuses = ["posted", "pending", "estimated"];
    entries.push({
      id: `oracle-entry-${index}`,
      economicKey: `oracle-economic-${index}`,
      sourceIdentity: `oracle-source-${index}`,
      accountId: index % 3 === 0 ? null : `account-${index % 9}`,
      memberId: `member-${index % 4}`,
      kind,
      amountMinor,
      currency: index % 5 === 0 ? "EUR" : "USD",
      status: statuses[Math.floor(random() * statuses.length)],
      reversalOf: null,
      date: `2026-${String(1 + (index % 12)).padStart(2, "0")}-15`,
    });
  }

  const oracle = { realizedNetGainMinor: 0, cashFlowMinor: 0, refundPrincipalMinor: 0, noncashCreditMinor: 0, unredeemedEstimateMinor: 0, avoidedLossEstimateMinor: 0 };
  for (const event of entries) {
    if (event.currency !== "USD") continue;
    if (event.status === "posted" && (gains.has(event.kind) || costs.has(event.kind))) oracle.realizedNetGainMinor += event.amountMinor;
    if (event.status === "posted" && !notCashFlow.has(event.kind)) oracle.cashFlowMinor += event.amountMinor;
    if (event.status === "posted" && event.kind === "refund_principal") oracle.refundPrincipalMinor += event.amountMinor;
    if (event.status === "posted" && event.kind === "noncash_credit") oracle.noncashCreditMinor += event.amountMinor;
    if (event.kind === "unredeemed_reward_estimate" || event.kind === "cashback_inventory") oracle.unredeemedEstimateMinor += event.amountMinor;
    if (event.kind === "avoided_loss_estimate") oracle.avoidedLossEstimateMinor += event.amountMinor;
  }
  assert.deepEqual(summarizeLedger(entries, "USD"), { ...oracle, currency: "USD" });
  assert.deepEqual(summarizeLedger(entries, "EUR").currency, "EUR");
});

test("Q2: benefit balance matches a separate period-and-evidence oracle", () => {
  const rule = {
    id: "benefit-oracle-1", accountId: "wallet-account-oracle-1", currency: "USD", capMinor: 10_000,
    cadence: "annual", timezone: "UTC", anniversaryAnchor: null,
    effectiveFrom: "2026-01-01", effectiveTo: "2026-12-31", scope: "account",
    enrollmentRequired: false, status: "confirmed", provenance: proof,
  };
  const uses = [
    { eventIdentity: "use-original", accountId: rule.accountId, benefitId: rule.id, periodKey: "2026", date: "2026-03-01", amountMinor: 2_400, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "confirmed" },
    { eventIdentity: "use-reversal", accountId: rule.accountId, benefitId: rule.id, periodKey: "2026", date: "2026-03-04", amountMinor: -400, currency: "USD", subjectMemberId: null, posting: "posted", reversalOf: "use-original", evidence: "confirmed" },
    { eventIdentity: "use-pending", accountId: rule.accountId, benefitId: rule.id, periodKey: "2026", date: "2026-05-01", amountMinor: 3_000, currency: "USD", subjectMemberId: null, posting: "pending", evidence: "confirmed" },
    { eventIdentity: "use-unknown", accountId: rule.accountId, benefitId: rule.id, periodKey: null, date: null, amountMinor: 700, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "unknown" },
    { eventIdentity: "use-stale", accountId: rule.accountId, benefitId: rule.id, periodKey: "2026", date: "2026-08-01", amountMinor: 200, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "stale" },
    { eventIdentity: "use-period-mismatch", accountId: rule.accountId, benefitId: rule.id, periodKey: "wrong-period", date: "2026-09-10", amountMinor: 300, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "confirmed" },
    { eventIdentity: "use-prior-year", accountId: rule.accountId, benefitId: rule.id, periodKey: "2025", date: "2025-11-01", amountMinor: 5_000, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "confirmed" },
    { eventIdentity: "other-benefit", accountId: rule.accountId, benefitId: "different-benefit", periodKey: "2026", date: "2026-02-01", amountMinor: 9_000, currency: "USD", subjectMemberId: null, posting: "posted", evidence: "confirmed" },
  ];
  const balance = currentBenefitBalance({ rule, asOf: "2026-11-27", enrollment: { value: false, status: "unknown", provenance: null }, uses });

  const current = uses.filter((use) => use.accountId === rule.accountId && use.benefitId === rule.id && use.date?.startsWith("2026-"));
  const confirmed = current.filter((use) => use.evidence === "confirmed" && use.posting === "posted" && use.periodKey === "2026").reduce((sum, use) => sum + use.amountMinor, 0);
  const pending = current.filter((use) => use.evidence === "confirmed" && use.posting === "pending" && use.periodKey === "2026").reduce((sum, use) => sum + use.amountMinor, 0);
  const unresolved = current.filter((use) => use.evidence !== "confirmed" || use.periodKey !== "2026").reduce((sum, use) => sum + Math.abs(use.amountMinor), 0) + 700;
  assert.equal(balance.status, "partial");
  assert.equal(balance.period?.key, "2026");
  assert.equal(balance.confirmedUsed?.minor, confirmed);
  assert.equal(balance.pendingUsed?.minor, pending);
  assert.equal(balance.unresolvedUsage?.minor, unresolved);
  assert.equal(balance.confirmedRemaining?.minor, rule.capMinor - confirmed);
  assert.equal(balance.expectedRemainingAfterPending?.minor, rule.capMinor - confirmed - pending);
  assert.equal(balance.overage?.minor, 0);
});

test("Q2: issuer velocity eligibility matches an independent inclusive rolling-window oracle", () => {
  const asOf = "2026-11-27";
  const windowStart = "2024-11-27";
  const rule = {
    id: "issuer-rule-oracle-1", issuerId: "issuer-oracle", windowMonths: 24, maximumApplications: 5,
    countsStatuses: ["approved", "pending"], includeWindowStart: true,
    includedApplicantRoles: ["primary", "joint_owner"], status: "confirmed", provenance: proof,
  };
  const applications = [
    { id: "boundary", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f1", applicantRole: "primary", status: "approved", appliedOn: windowStart },
    { id: "recent-1", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f2", applicantRole: "primary", status: "approved", appliedOn: "2025-01-02" },
    { id: "recent-2", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f3", applicantRole: "joint_owner", status: "pending", appliedOn: "2025-06-15" },
    { id: "recent-3", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f4", applicantRole: "primary", status: "approved", appliedOn: "2026-02-04" },
    { id: "recent-4", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f5", applicantRole: "primary", status: "approved", appliedOn: "2026-10-01" },
    { id: "recent-5", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f11", applicantRole: "primary", status: "approved", appliedOn: "2026-11-01" },
    { id: "outside", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f6", applicantRole: "primary", status: "approved", appliedOn: "2024-11-26" },
    { id: "future", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f7", applicantRole: "primary", status: "approved", appliedOn: "2026-11-28" },
    { id: "denied", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f8", applicantRole: "primary", status: "denied", appliedOn: "2026-05-01" },
    { id: "authorized-user", memberId: "member-oracle", issuerId: rule.issuerId, productFamilyId: "f9", applicantRole: "authorized_user", status: "approved", appliedOn: "2026-05-01" },
    { id: "other-member", memberId: "someone-else", issuerId: rule.issuerId, productFamilyId: "f10", applicantRole: "primary", status: "approved", appliedOn: "2026-05-01" },
  ];
  const expectedCount = new Set(applications.filter((application) =>
    application.memberId === "member-oracle" && application.issuerId === rule.issuerId &&
    ["primary", "joint_owner"].includes(application.applicantRole) && ["approved", "pending"].includes(application.status) &&
    application.appliedOn >= windowStart && application.appliedOn <= asOf,
  ).map((application) => application.id)).size;
  const result = evaluateVelocityEligibility({
    memberId: "member-oracle", issuerId: rule.issuerId, asOf, rule, applications,
    coverage: { status: "complete", startsOn: windowStart, endsOn: asOf, sourceId: "synthetic-complete-window" },
  });
  assert.equal(expectedCount, 6);
  assert.equal(result.status, "ineligible");
  assert.equal(result.countedApplications, expectedCount);
  assert.equal(result.remainingSlots, Math.max(0, rule.maximumApplications - expectedCount));
  assert.equal(result.windowStart, windowStart);
  assert.equal(result.windowEnd, asOf);
});

test("Q2: realized redemption value rounds exact cents-per-point and refuses stale evidence", () => {
  const random = seededRandom(0x52574432);
  const decimals = 6;
  const factor = 10n ** BigInt(decimals);
  for (let index = 0; index < 500; index += 1) {
    const avoided = BigInt(1 + Math.floor(random() * 5_000_000));
    const fees = BigInt(Math.floor(random() * Number(avoided)));
    const points = BigInt(1 + Math.floor(random() * 2_000_000));
    const net = avoided - fees;
    const expectedScaled = (net * factor * 2n + points) / (2n * points);
    const whole = expectedScaled / factor;
    const fraction = (expectedScaled % factor).toString().padStart(decimals, "0");
    const result = realizedCentsPerPoint({ cashAvoidedCents: avoided, incrementalFeesCents: fees, pointsRedeemed: points, provenance: proof, evidenceStatus: "confirmed", decimals });
    assert.equal(result.status, "known");
    assert.equal(result.netCents, net);
    assert.equal(result.centsPerPoint, `${whole}.${fraction}`);
  }
  assert.deepEqual(realizedCentsPerPoint({ cashAvoidedCents: 5000n, incrementalFeesCents: 100n, pointsRedeemed: 3000n, provenance: proof, evidenceStatus: "stale" }), {
    status: "unknown", reason: "Redemption price evidence is not confirmed",
  });
});
