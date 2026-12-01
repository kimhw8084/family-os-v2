import test from "node:test";
import assert from "node:assert/strict";
import { findDuplicateAccountIds, normalizeLastFour, uniqueAccountCount } from "../../packages/modules/wallet/src/accounts.ts";
import { evaluateVelocityEligibility } from "../../packages/modules/wallet/src/eligibility.ts";
import { resolveEffectiveVersion } from "../../packages/modules/wallet/src/terms.ts";

const proof = {
  sourceId: "fixture:issuer-terms",
  evidenceRef: "fixture://wallet/issuer-rule-v1",
  capturedAt: "2026-11-26T12:00:00Z",
  asOf: "2026-11-26",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  verifiedAt: "2026-11-26",
  policyVersion: "fixture-1",
};

test("W-T-R015: only four masked digits can enter the wallet account model", () => {
  assert.equal(normalizeLastFour("0042"), "0042");
  assert.equal(normalizeLastFour(null), null);
  assert.throws(() => normalizeLastFour("4111111111110042"), /four-digit masked/);
  assert.throws(() => normalizeLastFour("42"), /four-digit masked/);
});

test("W-T-R004 and W-T-R024: primary/AU replacement cards share one namespaced account", () => {
  const base = {
    householdId: "household-a",
    ownerId: "member-a",
    sourceNamespace: "issuer-x:checking-export-1",
    sourceAccountId: "opaque-account-7",
    issuerId: "issuer-x",
    productId: "product-y",
    productVersionId: null,
    lifecycle: "active",
    openedOn: "2025-01-01",
    closedOn: null,
    lastFour: "0042",
  };
  const accounts = [{ ...base, id: "account-record-1" }, { ...base, id: "account-record-2" }];
  assert.deepEqual(findDuplicateAccountIds(accounts), [{ key: "household-a:issuer-x:checking-export-1:opaque-account-7", accountIds: ["account-record-1", "account-record-2"] }]);
  assert.equal(uniqueAccountCount(accounts), 1);
  assert.equal(uniqueAccountCount([{ ...accounts[0], householdId: "household-a" }, { ...accounts[1], householdId: "household-b" }]), 2);
});

test("W-T-R039: terms outside a sourced effective period stay unknown and stale terms stay stale", () => {
  const versions = [{ id: "terms-1", effectiveFrom: "2026-01-01", effectiveTo: "2026-06-30", status: "stale", value: { feeMinor: 9500 }, provenance: proof }];
  assert.deepEqual(resolveEffectiveVersion(versions, "2026-07-01"), { status: "unknown", value: null, provenance: null, reason: "No sourced terms cover 2026-07-01" });
  const stale = resolveEffectiveVersion(versions, "2026-06-30");
  assert.equal(stale.status, "stale");
  assert.equal(stale.value.feeMinor, 9500);
  const invalidAsOf = resolveEffectiveVersion(versions, "2026-02-30");
  assert.equal(invalidAsOf.status, "unknown");
  assert.match(invalidAsOf.reason, /Invalid as-of date/);
  const invalidRange = resolveEffectiveVersion([{ ...versions[0], effectiveFrom: "2026-13-01" }], "2026-06-30");
  assert.equal(invalidRange.status, "unknown");
  assert.match(invalidRange.reason, /Invalid effective date/);
  const reversedRange = resolveEffectiveVersion([{ ...versions[0], effectiveFrom: "2026-07-01", effectiveTo: "2026-06-30" }], "2026-06-30");
  assert.equal(reversedRange.status, "unknown");
  assert.match(reversedRange.reason, /range is reversed/);
});

test("W-T-R041: overlapping product versions become disputed instead of choosing one silently", () => {
  const versions = [
    { id: "a", effectiveFrom: "2026-01-01", effectiveTo: "2026-12-31", status: "confirmed", value: { annualFee: 9500 }, provenance: proof },
    { id: "b", effectiveFrom: "2026-06-01", effectiveTo: null, status: "confirmed", value: { annualFee: 12500 }, provenance: { ...proof, evidenceRef: "fixture://wallet/issuer-rule-v2" } },
  ];
  const result = resolveEffectiveVersion(versions, "2026-07-01");
  assert.equal(result.status, "disputed");
  assert.equal(result.value, null);
  assert.equal(result.provenance.length, 2);
});

const rule = {
  id: "fixture-velocity-24m",
  issuerId: "issuer-x",
  windowMonths: 24,
  maximumApplications: 5,
  countsStatuses: ["approved", "pending"],
  includeWindowStart: true,
  includedApplicantRoles: ["primary"],
  status: "confirmed",
  provenance: proof,
};

test("W-T-R047 and W-T-R063: rolling window uses the exact sourced lower boundary", () => {
  const result = evaluateVelocityEligibility({
    memberId: "member-a",
    issuerId: "issuer-x",
    asOf: "2026-11-26",
    rule,
    coverage: { status: "complete", startsOn: "2024-11-26", endsOn: "2026-11-26", sourceId: "fixture:application-history" },
    applications: [
      { id: "before-boundary", memberId: "member-a", issuerId: "issuer-x", productFamilyId: "p", applicantRole: "primary", status: "approved", appliedOn: "2024-11-25" },
      { id: "on-boundary", memberId: "member-a", issuerId: "issuer-x", productFamilyId: "p", applicantRole: "primary", status: "approved", appliedOn: "2024-11-26" },
      { id: "two", memberId: "member-a", issuerId: "issuer-x", productFamilyId: "q", applicantRole: "primary", status: "approved", appliedOn: "2025-01-01" },
      { id: "three", memberId: "member-a", issuerId: "issuer-x", productFamilyId: "r", applicantRole: "primary", status: "pending", appliedOn: "2025-04-01" },
      { id: "four", memberId: "member-a", issuerId: "issuer-x", productFamilyId: "s", applicantRole: "primary", status: "approved", appliedOn: "2026-02-01" },
    ],
  });
  assert.equal(result.status, "eligible");
  assert.equal(result.windowStart, "2024-11-26");
  assert.equal(result.countedApplications, 4);
  assert.equal(result.remainingSlots, 1);
});

test("W-T-R051: authorized-user events count only when the exact sourced rule includes them", () => {
  const applications = [{ id: "au", memberId: "member-a", issuerId: "issuer-x", productFamilyId: "p", applicantRole: "authorized_user", status: "approved", appliedOn: "2025-02-01" }];
  const base = { memberId: "member-a", issuerId: "issuer-x", asOf: "2026-11-26", applications, coverage: { status: "complete", startsOn: "2024-11-26", endsOn: "2026-11-26", sourceId: "fixture:application-history" } };
  const excluded = evaluateVelocityEligibility({ ...base, rule });
  const included = evaluateVelocityEligibility({ ...base, rule: { ...rule, includedApplicantRoles: ["primary", "authorized_user"] } });
  assert.equal(excluded.countedApplications, 0);
  assert.equal(included.countedApplications, 1);
});

test("W-T-R056: incomplete application coverage returns unknown, not eligible", () => {
  const result = evaluateVelocityEligibility({
    memberId: "member-a", issuerId: "issuer-x", asOf: "2026-11-26", rule,
    coverage: { status: "partial", startsOn: "2025-01-01", endsOn: "2026-11-26", sourceId: "fixture:partial-history" },
    applications: [],
  });
  assert.equal(result.status, "unknown");
  assert.equal(result.countedApplications, null);
  assert.match(result.reason, /does not cover the full/);
});

test("W-T-R056: a potentially counted application with a missing date keeps eligibility unknown", () => {
  const result = evaluateVelocityEligibility({
    memberId: "member-a", issuerId: "issuer-x", asOf: "2026-11-26", rule,
    coverage: { status: "complete", startsOn: "2024-11-26", endsOn: "2026-11-26", sourceId: "fixture:complete-range" },
    applications: [{ id: "undated", memberId: "member-a", issuerId: "issuer-x", productFamilyId: "p", applicantRole: "primary", status: "approved", appliedOn: null }],
  });
  assert.equal(result.status, "unknown");
  assert.equal(result.countedApplications, null);
  assert.match(result.reason, /no valid date/);
});

