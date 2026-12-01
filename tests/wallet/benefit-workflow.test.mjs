import test from "node:test";
import assert from "node:assert/strict";
import { calculateBenefitBalance, validateBenefitDefinition, validateBenefitUse } from "../../packages/modules/wallet/src/benefit-workflow.ts";

const NOW = "2026-11-27T12:00:00.000Z";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const BENEFIT = "22222222-2222-4222-8222-222222222222";
const USE_ONE = "33333333-3333-4333-8333-333333333333";
const USE_TWO = "44444444-4444-4444-8444-444444444444";
const MEMBER_ONE = "55555555-5555-4555-8555-555555555555";
const MEMBER_TWO = "66666666-6666-4666-8666-666666666666";
const EVIDENCE = "77777777-7777-4777-8777-777777777777";

function benefitInput(overrides = {}) {
  return {
    label: "Synthetic monthly travel credit",
    accountRef: ACCOUNT,
    currency: "USD",
    cap: "100.00",
    cadence: "monthly",
    timezone: "America/Chicago",
    anniversaryAnchor: null,
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    scope: "account",
    enrollmentRequirement: "not_required",
    enrollmentState: "unknown",
    termsState: "unknown",
    sourceEvidenceRef: null,
    sourceLabel: null,
    sourceAsOf: null,
    ownerConfirmedTerms: false,
    ownerConfirmedEnrollment: false,
    ...overrides,
  };
}

function useInput(overrides = {}) {
  return {
    benefitRef: BENEFIT,
    amount: "12.34",
    date: "2026-11-05",
    subjectMemberId: null,
    subjectEligibilityState: "not_applicable",
    posting: "posted",
    evidenceState: "unknown",
    sourceEvidenceRef: null,
    sourceLabel: null,
    ownerConfirmedUse: false,
    ownerConfirmedSubjectEligibility: false,
    sourceAsOf: null,
    ...overrides,
  };
}

function confirmedBenefit(overrides = {}) {
  return validateBenefitDefinition(BENEFIT, benefitInput({
    sourceEvidenceRef: EVIDENCE,
    sourceLabel: "Synthetic private attachment",
    sourceAsOf: "2026-11-01",
    termsState: "unknown",
    ownerConfirmedTerms: true,
    ...overrides,
  }), { now: NOW, evidenceAvailable: true });
}

test("W-T-R101/R130: explicit current source confirmation persists exact terms and provenance", () => {
  const benefit = confirmedBenefit();
  assert.equal(benefit.capMinor, 10_000);
  assert.equal(benefit.status, "confirmed");
  assert.equal(benefit.provenance.evidenceRef, EVIDENCE);
  assert.equal(benefit.provenance.asOf, "2026-11-01");
  assert.equal(benefit.enrollment.status, "confirmed");
  assert.equal(benefit.enrollment.value, false);
});

test("W-T-R101/R130: unknown, estimated, stale and disputed terms never create a numeric balance", () => {
  for (const state of ["unknown", "estimated", "stale", "disputed"]) {
    const benefit = validateBenefitDefinition(BENEFIT, benefitInput({ termsState: state }), { now: NOW, evidenceAvailable: false });
    const balance = calculateBenefitBalance(benefit, [], NOW);
    assert.equal(benefit.status, state);
    assert.equal(benefit.provenance, null);
    assert.equal(balance.status, "unknown");
    assert.equal(balance.confirmedRemaining, null);
  }
});

test("W-T-R130: stale or disputed evidence cannot be upgraded by a confirmation checkbox", () => {
  for (const state of ["stale", "disputed"]) {
    assert.throws(() => confirmedBenefit({ termsState: state }), /terms_state_requires_review/);
  }
  const benefit = confirmedBenefit();
  for (const state of ["stale", "disputed"]) {
    assert.throws(() => validateBenefitUse(USE_ONE, useInput({
      sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic private statement", sourceAsOf: "2026-11-05",
      ownerConfirmedUse: true, evidenceState: state,
    }), benefit, { now: NOW, evidenceAvailable: true }), /evidence_state_requires_review/);
  }
});

test("W-T-R101: deterministic independent cent oracle separates posted, pending and unresolved use", () => {
  const benefit = confirmedBenefit();
  const posted = validateBenefitUse(USE_ONE, useInput({
    amount: "12.34", posting: "posted", evidenceState: "unknown", sourceEvidenceRef: EVIDENCE,
    sourceLabel: "Synthetic monthly statement", sourceAsOf: "2026-11-05", ownerConfirmedUse: true,
  }), benefit, { now: NOW, evidenceAvailable: true });
  const pending = validateBenefitUse(USE_TWO, useInput({
    amount: "5.00", posting: "pending", evidenceState: "unknown", sourceEvidenceRef: EVIDENCE,
    sourceLabel: "Synthetic pending statement", sourceAsOf: "2026-11-06", ownerConfirmedUse: true,
  }), benefit, { now: NOW, evidenceAvailable: true });
  const uncertain = validateBenefitUse("88888888-8888-4888-8888-888888888888", useInput({ amount: "1.00", evidenceState: "disputed" }), benefit, { now: NOW, evidenceAvailable: false });
  assert.equal(posted.amountMinor, 1_234);
  assert.equal(posted.evidence, "confirmed");
  assert.equal(posted.periodKey, "2026-11");
  assert.equal(pending.posting, "pending");
  assert.equal(pending.evidence, "confirmed");
  assert.equal(uncertain.evidence, "disputed");
  const balance = calculateBenefitBalance(benefit, [posted, pending, uncertain], NOW);
  assert.deepEqual(balance.confirmedRemaining, { minor: 8_766, currency: "USD" });
  assert.deepEqual(balance.expectedRemainingAfterPending, { minor: 8_266, currency: "USD" });
  assert.deepEqual(balance.pendingUsed, { minor: 500, currency: "USD" });
  assert.deepEqual(balance.unresolvedUsage, { minor: 100, currency: "USD" });
});

test("W-T-R130: confirmation requires owner-private evidence, a source date, and a use date", () => {
  assert.throws(() => validateBenefitDefinition(BENEFIT, benefitInput({
    sourceEvidenceRef: EVIDENCE, ownerConfirmedTerms: true,
  }), { now: NOW, evidenceAvailable: true }), /source_as_of_required/);
  assert.throws(() => validateBenefitDefinition(BENEFIT, benefitInput({
    sourceEvidenceRef: EVIDENCE, sourceAsOf: "2026-11-01", ownerConfirmedTerms: true,
  }), { now: NOW, evidenceAvailable: false }), /source_evidence_unavailable/);
  const benefit = confirmedBenefit();
  assert.throws(() => validateBenefitUse(USE_ONE, useInput({
    sourceEvidenceRef: EVIDENCE, sourceAsOf: "2026-11-05", ownerConfirmedUse: true, date: null,
  }), benefit, { now: NOW, evidenceAvailable: true }), /use_date_required/);
  assert.throws(() => validateBenefitUse(USE_ONE, useInput({
    sourceEvidenceRef: "https://issuer.example/terms", sourceAsOf: "2026-11-05", ownerConfirmedUse: true,
  }), benefit, { now: NOW, evidenceAvailable: true }), /source_evidence_invalid/);
});

test("W-T-R101: eligibility and enrollment uncertainty block availability without inferred cadence", () => {
  const missingCadence = confirmedBenefit({ cadence: null });
  assert.equal(calculateBenefitBalance(missingCadence, [], NOW).confirmedRemaining, null);
  const unknownEnrollment = validateBenefitDefinition(BENEFIT, benefitInput({
    sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic private attachment", sourceAsOf: "2026-11-01",
    termsState: "unknown", enrollmentRequirement: "unknown", ownerConfirmedTerms: true,
  }), { now: NOW, evidenceAvailable: true });
  assert.equal(unknownEnrollment.enrollment.status, "unknown");
  assert.equal(calculateBenefitBalance(unknownEnrollment, [], NOW).confirmedRemaining, null);
});

test("W-T-R127: owner-recorded enrollment requires confirmed terms and an explicit account state", () => {
  const unverifiedEnrollment = confirmedBenefit({
    enrollmentRequirement: "required", enrollmentState: "enrolled", ownerConfirmedEnrollment: false,
  });
  assert.equal(unverifiedEnrollment.enrollment.status, "unknown");
  assert.equal(calculateBenefitBalance(unverifiedEnrollment, [], NOW).confirmedRemaining, null);

  const enrolled = confirmedBenefit({
    enrollmentRequirement: "required", enrollmentState: "enrolled", ownerConfirmedEnrollment: true,
  });
  assert.deepEqual(calculateBenefitBalance(enrolled, [], NOW).confirmedRemaining, { minor: 10_000, currency: "USD" });

  const notEnrolled = confirmedBenefit({
    enrollmentRequirement: "required", enrollmentState: "not_enrolled", ownerConfirmedEnrollment: true,
  });
  assert.equal(calculateBenefitBalance(notEnrolled, [], NOW).status, "inactive");
  assert.throws(() => confirmedBenefit({ enrollmentRequirement: "unknown", ownerConfirmedEnrollment: true }), /enrollment_requirement_confirmation_required/);
});

test("W-T-R134: distinct benefit uses aggregate once in the allowance period", () => {
  const benefit = confirmedBenefit();
  const evidence = {
    sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic monthly statement", sourceAsOf: "2026-11-05", ownerConfirmedUse: true,
  };
  const first = validateBenefitUse(USE_ONE, useInput({ amount: "12.34", ...evidence }), benefit, { now: NOW, evidenceAvailable: true });
  const second = validateBenefitUse(USE_TWO, useInput({ amount: "5.66", date: "2026-11-06", ...evidence }), benefit, { now: NOW, evidenceAvailable: true });
  const balance = calculateBenefitBalance(benefit, [first, first, second], NOW);
  assert.deepEqual(balance.confirmedUsed, { minor: 1_800, currency: "USD" });
  assert.deepEqual(balance.confirmedRemaining, { minor: 8_200, currency: "USD" });
  assert.equal(balance.status, "partial");
});

test("CX010: an evidenced issuer credit reversal restores the exact allowance without changing its original use", () => {
  const benefit = confirmedBenefit();
  const evidence = {
    sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic issuer reversal statement", sourceAsOf: "2026-11-25",
    ownerConfirmedUse: true, evidenceState: "unknown", posting: "posted",
  };
  const original = validateBenefitUse(USE_ONE, useInput({ amount: "40.00", ...evidence, sourceLabel: "Synthetic posted issuer credit", date: "2026-11-05" }), benefit,
    { now: NOW, evidenceAvailable: true });
  const reversal = validateBenefitUse(USE_TWO, useInput({ amount: "15.00", date: "2026-11-25", reversalOf: USE_ONE, ...evidence }), benefit,
    { now: NOW, evidenceAvailable: true, existingUses: [original] });

  assert.equal(original.amountMinor, 4_000);
  assert.equal(original.reversalOf, null);
  assert.equal(reversal.amountMinor, -1_500);
  assert.equal(reversal.reversalOf, USE_ONE);
  const balance = calculateBenefitBalance(benefit, [original, reversal], NOW);
  assert.equal(balance.status, "partial");
  assert.equal(balance.period?.key, "2026-11");
  assert.deepEqual(balance.confirmedUsed, { minor: 2_500, currency: "USD" });
  assert.deepEqual(balance.confirmedRemaining, { minor: 7_500, currency: "USD" });
  assert.deepEqual(balance.expectedRemainingAfterPending, { minor: 7_500, currency: "USD" });
  assert.deepEqual(balance.overage, { minor: 0, currency: "USD" });
  assert.equal(balance.reason, null);

  assert.throws(() => validateBenefitUse("88888888-8888-4888-8888-888888888881", useInput({
    amount: "25.01", date: "2026-11-26", reversalOf: USE_ONE, ...evidence,
  }), benefit, { now: NOW, evidenceAvailable: true, existingUses: [original, reversal] }), /reversal_amount_exceeds_remaining/);
  assert.throws(() => validateBenefitUse("88888888-8888-4888-8888-888888888882", useInput({
    amount: "1.00", date: "2026-12-01", reversalOf: USE_ONE, ...evidence,
  }), benefit, { now: NOW, evidenceAvailable: true, existingUses: [original] }), /reversal_original_invalid/);
  assert.throws(() => validateBenefitUse("88888888-8888-4888-8888-888888888883", useInput({
    amount: "1.00", date: "2026-11-26", reversalOf: USE_ONE, ...evidence, posting: "pending",
  }), benefit, { now: NOW, evidenceAvailable: true, existingUses: [original] }), /reversal_must_be_posted/);
});

test("W-T-R101: eligible party benefits require a member and only count that member's uses", () => {
  const benefit = confirmedBenefit({ scope: "eligible_party" });
  assert.throws(() => validateBenefitUse(USE_ONE, useInput({
    subjectMemberId: MEMBER_ONE, sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic private statement",
    subjectEligibilityState: "unknown", sourceAsOf: "2026-11-05", ownerConfirmedUse: true,
    ownerConfirmedSubjectEligibility: false,
  }), benefit, { now: NOW, evidenceAvailable: true }), /subject_eligibility_confirmation_required/);
  const memberOneUse = validateBenefitUse(USE_ONE, useInput({
    subjectMemberId: MEMBER_ONE, sourceEvidenceRef: EVIDENCE, sourceLabel: "Synthetic private statement",
    subjectEligibilityState: "unknown", sourceAsOf: "2026-11-05", ownerConfirmedUse: true,
    ownerConfirmedSubjectEligibility: true,
  }), benefit, { now: NOW, evidenceAvailable: true });
  const memberTwoUse = validateBenefitUse(USE_TWO, useInput({
    subjectMemberId: MEMBER_TWO, amount: "30.00", sourceEvidenceRef: EVIDENCE,
    sourceLabel: "Synthetic private statement", subjectEligibilityState: "unknown", sourceAsOf: "2026-11-05",
    ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: true,
  }), benefit, { now: NOW, evidenceAvailable: true });
  assert.equal(memberOneUse.subjectEligibilityState, "confirmed");
  assert.equal(memberOneUse.ownerConfirmedSubjectEligibility, true);
  assert.equal(calculateBenefitBalance(benefit, [memberOneUse, memberTwoUse], NOW).confirmedRemaining, null);
  assert.deepEqual(calculateBenefitBalance(benefit, [memberOneUse, memberTwoUse], NOW, MEMBER_ONE).confirmedRemaining, { minor: 8_766, currency: "USD" });
  assert.deepEqual(calculateBenefitBalance(benefit, [memberOneUse, memberTwoUse], NOW, MEMBER_TWO).confirmedRemaining, { minor: 7_000, currency: "USD" });
});

test("W-T-R101: reject invalid money, timezone, identifiers, scope, dates and cross-benefit references", () => {
  assert.throws(() => validateBenefitDefinition(BENEFIT, benefitInput({ cap: "1.001" }), { now: NOW, evidenceAvailable: false }), /cap_invalid/);
  assert.throws(() => validateBenefitDefinition(BENEFIT, benefitInput({ timezone: "Unknown/Zone" }), { now: NOW, evidenceAvailable: false }), /timezone_invalid/);
  assert.throws(() => validateBenefitDefinition(BENEFIT, benefitInput({ accountRef: "invalid" }), { now: NOW, evidenceAvailable: false }), /account_reference_invalid/);
  assert.throws(() => validateBenefitDefinition(BENEFIT, benefitInput({ effectiveFrom: "2026-12-01", effectiveTo: "2026-01-01" }), { now: NOW, evidenceAvailable: false }), /effective_dates_invalid/);
  const benefit = confirmedBenefit();
  assert.throws(() => validateBenefitUse(USE_ONE, useInput({ amount: "0.00" }), benefit, { now: NOW, evidenceAvailable: false }), /amount_invalid/);
  assert.throws(() => validateBenefitUse(USE_ONE, useInput({ benefitRef: ACCOUNT }), benefit, { now: NOW, evidenceAvailable: false }), /benefit_reference_invalid/);
  assert.throws(() => validateBenefitUse(USE_ONE, useInput({ subjectMemberId: MEMBER_ONE }), benefit, { now: NOW, evidenceAvailable: false }), /subject_member_invalid/);
});
