import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVelocityAssessment, validateOwnerApplication } from '../../packages/modules/wallet/src/eligibility-workflow.ts';
import { buildRenewalReview, matchesPrivateIssuerFeeReview } from '../../packages/modules/wallet/src/renewal-workflow.ts';

const owner = '73333333-3333-4333-8333-333333333333';
const appId = '74444444-4444-4444-8444-444444444444';
const assessmentId = '75555555-5555-4555-8555-555555555555';
const cardId = '76666666-6666-4666-8666-666666666666';
const reviewId = '77777777-7777-4777-8777-777777777777';
const now = '2026-11-27T12:00:00.000Z';
const source = 'https://issuer.example/rules';

function baseAssessment(overrides = {}) {
  return {
    recordRef: assessmentId,
    ownerId: owner,
    now,
    asOf: '2026-11-27',
    ruleInput: {
      issuerId: 'synthbank', windowMonths: 24, maximumApplications: 2,
      countsStatuses: ['approved', 'pending'], includeWindowStart: true,
      includedApplicantRoles: ['primary'], sourceLabel: 'Synthetic issuer rule', sourceEvidenceRef: source,
      sourceAsOf: '2026-11-20', effectiveFrom: '2025-01-01', effectiveTo: null, ownerConfirmedRule: true,
    },
    coverageInput: { startsOn: '2024-11-27', endsOn: '2026-11-27', sourceLabel: 'Owner-reviewed application history', ownerConfirmedComplete: true },
    applications: [],
    ...overrides,
  };
}

function completeAmount(minor, sourceLabel, asOf = '2026-11-20') {
  return { status: 'confirmed', minor, currency: 'USD', sourceLabel, sourceEvidenceRef: source, asOf, ownerConfirmed: true };
}

function completeAnnualValue(minor, sourceLabel, asOf = '2026-11-20') {
  return { ...completeAmount(minor, sourceLabel, asOf), periodStart: '2025-11-27', periodEnd: '2026-11-27', ownerConfirmedAnnualPeriod: true };
}

function baseRenewal(overrides = {}) {
  return {
    recordRef: reviewId,
    accountRef: cardId,
    now,
    asOf: '2026-11-27',
    annualFee: completeAmount(12_000, 'Synthetic fee statement'),
    renewalDate: { status: 'confirmed', value: '2026-12-15', sourceLabel: 'Synthetic statement', sourceEvidenceRef: source, asOf: '2026-11-20', ownerConfirmed: true },
    realizedValue: completeAnnualValue(14_738, 'Owner-reviewed benefit ledger'),
    obligations: { status: 'reviewed_clear', summary: 'No known open obligation after manual review.', sourceLabel: 'Synthetic account review', sourceEvidenceRef: source, asOf: '2026-11-27', ownerConfirmed: true },
    ...overrides,
  };
}

test('owner application validation fixes the member identity and preserves undated history as unknown input', () => {
  const saved = validateOwnerApplication(appId, owner, {
    issuerId: 'synthbank', productFamilyId: 'travel', applicantRole: 'primary', status: 'approved', appliedOn: null,
    sourceLabel: null, sourceEvidenceRef: null, sourceAsOf: null,
  }, now);
  assert.equal(saved.memberId, owner);
  assert.equal(saved.appliedOn, null);
  assert.throws(() => validateOwnerApplication('not-a-uuid', owner, {}, now), /identity/);
});

test('eligibility uses exact rolling-window boundary and only the specified issuer/status/role', () => {
  const applications = [
    { id: 'app-window-start', memberId: owner, issuerId: 'synthbank', productFamilyId: 'travel', applicantRole: 'primary', status: 'approved', appliedOn: '2024-11-27' },
    { id: 'app-inside-window', memberId: owner, issuerId: 'synthbank', productFamilyId: 'cash', applicantRole: 'primary', status: 'pending', appliedOn: '2025-05-02' },
    { id: 'app-other-role', memberId: owner, issuerId: 'synthbank', productFamilyId: 'travel', applicantRole: 'authorized_user', status: 'approved', appliedOn: '2025-06-02' },
    { id: 'app-other-issuer', memberId: owner, issuerId: 'otherbank', productFamilyId: 'travel', applicantRole: 'primary', status: 'approved', appliedOn: '2025-06-03' },
  ];
  const included = buildVelocityAssessment(baseAssessment({ applications }));
  assert.equal(included.result.status, 'ineligible');
  assert.equal(included.result.countedApplications, 2);
  assert.deepEqual(included.applicationRefs, ['app-inside-window', 'app-other-role', 'app-window-start']);
  const exclusive = buildVelocityAssessment(baseAssessment({ applications, ruleInput: { ...baseAssessment().ruleInput, includeWindowStart: false } }));
  assert.equal(exclusive.result.status, 'eligible');
  assert.equal(exclusive.result.countedApplications, 1);
  assert.equal(exclusive.result.remainingSlots, 1);
});

test('eligibility stays unknown with incomplete history, unconfirmed source, future source, or undated countable application', () => {
  const app = { id: appId, memberId: owner, issuerId: 'synthbank', productFamilyId: 'travel', applicantRole: 'primary', status: 'approved', appliedOn: '2025-01-01' };
  const incomplete = buildVelocityAssessment(baseAssessment({ applications: [app], coverageInput: { ...baseAssessment().coverageInput, ownerConfirmedComplete: false } }));
  assert.equal(incomplete.result.status, 'unknown');
  assert.match(incomplete.result.reason, /cover the full/);
  const unconfirmed = buildVelocityAssessment(baseAssessment({ ruleInput: { ...baseAssessment().ruleInput, ownerConfirmedRule: false } }));
  assert.equal(unconfirmed.result.status, 'unknown');
  assert.match(unconfirmed.result.reason, /not confirmed/);
  const futureSource = buildVelocityAssessment(baseAssessment({ ruleInput: { ...baseAssessment().ruleInput, sourceAsOf: '2026-12-01' } }));
  assert.equal(futureSource.result.status, 'unknown');
  const undated = buildVelocityAssessment(baseAssessment({ applications: [{ ...app, appliedOn: null }] }));
  assert.equal(undated.result.status, 'unknown');
  assert.match(undated.result.reason, /no valid date/);
});

test('eligibility marks an out-of-effective-period rule stale and malformed or foreign-member entries cannot yield eligible', () => {
  const expired = buildVelocityAssessment(baseAssessment({ ruleInput: { ...baseAssessment().ruleInput, effectiveTo: '2026-01-01' } }));
  assert.equal(expired.rule.status, 'stale');
  assert.equal(expired.result.status, 'unknown');
  const foreign = buildVelocityAssessment(baseAssessment({ applications: [{ id: appId, memberId: '78888888-8888-4888-8888-888888888888', issuerId: 'synthbank', productFamilyId: 'travel', applicantRole: 'primary', status: 'approved', appliedOn: '2025-01-01' }] }));
  assert.equal(foreign.result.status, 'unknown');
  const malformed = buildVelocityAssessment(baseAssessment({ applications: [{ memberId: owner }] }));
  assert.equal(malformed.result.status, 'unknown');
});

test('renewal net-value matches independent integer-minor oracle and never emits a retain/close action', () => {
  const result = buildRenewalReview(baseRenewal({ annualFee: completeAmount(12_000, 'Synthetic fee'), realizedValue: completeAnnualValue(14_738, 'Synthetic benefit ledger') }));
  assert.deepEqual(result.annualNetValue, {
    status: 'confirmed',
    value: { minor: 2_738, currency: 'USD' },
    reason: 'Exact minor-unit calculation from owner-confirmed values',
  });
  assert.equal(result.reviewState, 'ready_for_owner_review');
  assert.equal(result.ownerReviewRequired, true);
  assert.equal(result.automatedAction, 'none');
});

test('renewal evidence degrades to estimated, stale, or unknown and blocks false readiness', () => {
  const missingSource = buildRenewalReview(baseRenewal({ annualFee: { ...completeAmount(12_000, 'Synthetic fee'), sourceEvidenceRef: null } }));
  assert.equal(missingSource.annualFee.status, 'estimated');
  assert.equal(missingSource.annualNetValue.status, 'estimated');
  assert.equal(missingSource.reviewState, 'incomplete');
  const unknown = buildRenewalReview(baseRenewal({ annualFee: { status: 'unknown', minor: null, currency: null, sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false } }));
  assert.equal(unknown.annualNetValue.status, 'unknown');
  assert.equal(unknown.annualNetValue.value, null);
  assert.equal(unknown.reviewState, 'incomplete');
  const stale = buildRenewalReview(baseRenewal({ realizedValue: { ...completeAnnualValue(14_738, 'Old ledger'), status: 'stale', ownerConfirmed: false } }));
  assert.equal(stale.annualNetValue.status, 'stale');
  const differentCurrency = buildRenewalReview(baseRenewal({ realizedValue: { ...completeAnnualValue(14_738, 'Other currency'), currency: 'CAD' } }));
  assert.equal(differentCurrency.annualNetValue.status, 'unknown');
  assert.match(differentCurrency.annualNetValue.reason, /Currency must match/);
});

test('issuer fee candidates retain a private owner-scoped reference and cannot confirm without an owner assertion', () => {
  const observationRef = '85555555-5555-4555-8555-555555555555';
  const sourceObservation = {
    observationRef, reviewSignal: { kind: 'possible_annual_fee' }, state: 'active', pending: false, currency: 'USD',
    minorUnitExponent: 2, amountMinor: 9_500, observedAt: '2026-11-27T12:00:00.000Z', sourceLabel: 'Plaid · Synthetic Bank',
  };
  const confirmedIssuerFee = { status: 'confirmed', minor: 9_500, currency: 'USD', sourceLabel: 'Plaid observation · Plaid · Synthetic Bank',
    sourceEvidenceRef: `familyos://issuer-observation/${observationRef}`, asOf: '2026-11-27', ownerConfirmed: true };
  assert.equal(matchesPrivateIssuerFeeReview(confirmedIssuerFee, sourceObservation), true);
  assert.equal(matchesPrivateIssuerFeeReview({ ...confirmedIssuerFee, minor: 9_501 }, sourceObservation), false);
  assert.equal(matchesPrivateIssuerFeeReview({ ...confirmedIssuerFee, asOf: '2026-11-26' }, sourceObservation), false);
  assert.equal(matchesPrivateIssuerFeeReview({ ...confirmedIssuerFee, sourceLabel: 'Plaid observation · Another Bank' }, sourceObservation), false);
  assert.equal(matchesPrivateIssuerFeeReview(confirmedIssuerFee, { ...sourceObservation, pending: true }), false);
  assert.equal(matchesPrivateIssuerFeeReview(confirmedIssuerFee, { ...sourceObservation, state: 'removed' }), false);
  assert.equal(matchesPrivateIssuerFeeReview(confirmedIssuerFee, { ...sourceObservation, reviewSignal: null }), false);
  assert.equal(matchesPrivateIssuerFeeReview(confirmedIssuerFee, null), false);
  const candidate = buildRenewalReview(baseRenewal({ annualFee: {
    status: 'estimated', minor: 9_500, currency: 'USD', sourceLabel: 'Plaid observation · Synthetic Bank',
    sourceEvidenceRef: `familyos://issuer-observation/${observationRef}`, asOf: '2026-11-27', ownerConfirmed: false,
  } }));
  assert.equal(candidate.annualFee.status, 'estimated');
  assert.equal(candidate.annualFee.value.minor, 9_500);
  assert.equal(candidate.annualFee.provenance.evidenceRef, `familyos://issuer-observation/${observationRef}`);
  assert.equal(candidate.annualFee.provenance.sourceId, 'plaid-issuer-observation');
  assert.equal(candidate.annualNetValue.status, 'estimated');
  assert.equal(candidate.reviewState, 'incomplete');
  assert.throws(() => buildRenewalReview(baseRenewal({ renewalDate: {
    status: 'confirmed', value: '2026-12-15', sourceLabel: 'Issuer observation',
    sourceEvidenceRef: `familyos://issuer-observation/${observationRef}`, asOf: '2026-11-27', ownerConfirmed: true,
  } })), /Invalid renewal date source reference/);
  const ownerConfirmed = buildRenewalReview(baseRenewal({ annualFee: {
    status: 'confirmed', minor: 9_500, currency: 'USD', sourceLabel: 'Plaid observation · Synthetic Bank',
    sourceEvidenceRef: `familyos://issuer-observation/${observationRef}`, asOf: '2026-11-27', ownerConfirmed: true,
  } }));
  assert.equal(ownerConfirmed.annualFee.status, 'confirmed', 'the server validation layer must verify the exact private source and the selected card match before trusting this assertion');
});

test('renewal readiness requires the manual obligations review and exact date', () => {
  const notReviewed = buildRenewalReview(baseRenewal({ obligations: { status: 'not_reviewed', summary: null, sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false } }));
  assert.equal(notReviewed.obligations.status, 'not_reviewed');
  assert.equal(notReviewed.reviewState, 'incomplete');
  const noDate = buildRenewalReview(baseRenewal({ renewalDate: { status: 'unknown', value: null, sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false } }));
  assert.equal(noDate.renewalDate.value, null);
  assert.equal(noDate.reviewState, 'incomplete');
  const futureEvidence = buildRenewalReview(baseRenewal({ annualFee: { ...completeAmount(12_000, 'Future fee statement', '2026-12-01') } }));
  assert.equal(futureEvidence.annualFee.status, 'unknown');
  assert.equal(futureEvidence.annualNetValue.status, 'unknown');
  assert.equal(futureEvidence.reviewState, 'incomplete');
  const noAnnualPeriod = buildRenewalReview(baseRenewal({ realizedValue: { ...completeAmount(14_738, 'Unbounded value source'), periodStart: null, periodEnd: null, ownerConfirmedAnnualPeriod: false } }));
  assert.equal(noAnnualPeriod.realizedValue.status, 'estimated');
  assert.equal(noAnnualPeriod.annualNetValue.status, 'estimated');
  assert.equal(noAnnualPeriod.reviewState, 'incomplete');
  assert.throws(() => buildRenewalReview(baseRenewal({ realizedValue: { ...completeAnnualValue(14_738, 'Reversed annual period'), periodStart: '2026-01-01', periodEnd: '2025-12-31' } })), /measurement period/);
});
