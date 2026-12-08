import test from "node:test";
import assert from "node:assert/strict";
import { issuerBenefitReviewObligation } from "../../packages/modules/wallet/issuer-benefit-review.mjs";
import { issuerBenefitScheduleScope } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const REF = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SNAPSHOT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const URL = "https://www.americanexpress.com/us/credit-cards/card/platinum/";

function currentTerms({ amount = "12000", cadence = "calendar_annual", state = "observed_unconfirmed", freshness = "fresh", effectiveFrom = "2026-01-01", effectiveTo = "2027-12-31", scope = undefined } = {}) {
  const field = (value) => ({ state: "observed_unconfirmed", value, candidates: [value], evidence: [{ snapshotRef: SNAPSHOT }], reason: "Synthetic exact official source fixture." });
  return {
    sources: [{ snapshotRef: SNAPSHOT, url: URL, matchedBenefit: true, freshness, editionFreshness: "fresh" }],
    terms: {
      amountSchedule: state === "disputed"
        ? { state, value: null, candidates: [{ amountMinor: amount }, { amountMinor: "8500" }], evidence: [{ snapshotRef: SNAPSHOT }] }
        : { state, value: state === "observed_unconfirmed" ? [{ amountMinor: amount, currency: "USD", kind: "statement_credit", cadence, ...(scope ? { scope } : {}) }] : null, candidates: [], evidence: [{ snapshotRef: SNAPSHOT }] },
      effectiveFrom: field(effectiveFrom), effectiveTo: field(effectiveTo), enrollmentRequirement: field("required"),
    },
  };
}

const benefit = (overrides = {}) => ({ ownerConfirmedTerms: true, capMinor: 12_000, cadence: "calendar_annual", scope: "account", enrollmentRequirement: "required", ...overrides });

test("only explicit per-account schedule wording is recognized for account-level review", () => {
  assert.equal(issuerBenefitScheduleScope("each enrolled account"), "account");
  assert.equal(issuerBenefitScheduleScope("Per account"), "account");
  assert.equal(issuerBenefitScheduleScope(undefined), "account");
  assert.equal(issuerBenefitScheduleScope("each eligible member"), null);
  assert.equal(issuerBenefitScheduleScope("per purchase"), null);
  const accountScopedChange = issuerBenefitReviewObligation({
    benefitRef: REF, benefit: benefit({ capMinor: 9_000 }), currentTerms: currentTerms({ scope: "each enrolled account" }), now: NOW,
  });
  assert.equal(accountScopedChange.reason, "issuer_terms_differ_from_confirmed_rule");
  assert.equal(issuerBenefitReviewObligation({
    benefitRef: REF, benefit: benefit({ capMinor: 9_000 }), currentTerms: currentTerms({ scope: "each eligible member" }), now: NOW,
  }), null);
});

test("issuer terms do not create owner work from unconfirmed, unmatched, stale-edition, or undated evidence", () => {
  const base = currentTerms();
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit({ ownerConfirmedTerms: false }), currentTerms: base, now: NOW }), null);
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), currentTerms: { ...base, sources: [{ ...base.sources[0], matchedBenefit: false }] }, now: NOW }), null);
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), currentTerms: { ...base, sources: [{ ...base.sources[0], editionFreshness: "stale" }] }, now: NOW }), null);
  const undated = { ...base, terms: { ...base.terms, effectiveFrom: { state: "unknown", value: null }, effectiveTo: { state: "unknown", value: null } } };
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit({ capMinor: 10_000 }), currentTerms: undated, now: NOW }), null);
  const stale = { ...base, sources: [{ ...base.sources[0], freshness: "stale" }] };
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), currentTerms: stale, now: NOW }), null);
});

test("one exact, effective source mismatch creates a stable owner review; matching terms and replay create none", () => {
  const terms = currentTerms();
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), currentTerms: terms, now: NOW }), null);
  const mismatch = issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit({ capMinor: 9_000 }), currentTerms: terms, now: NOW });
  assert.equal(mismatch.reason, "issuer_terms_differ_from_confirmed_rule");
  assert.equal(mismatch.kind, "wallet.issuer_terms_review");
  assert.match(mismatch.obligationKey, /^issuer-benefit-review:[a-f0-9]{64}$/);
  assert.deepEqual(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit({ capMinor: 9_000 }), currentTerms: terms, now: NOW }), mismatch,
    "the obligation is stable across worker replays");
});

test("a new source revision or active conflict creates one changed-terms exception without reopening on identical replay", () => {
  const previous = currentTerms();
  const changed = currentTerms({ amount: "15000" });
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), previousTerms: previous, currentTerms: previous, now: NOW }), null);
  const obligation = issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), previousTerms: previous, currentTerms: changed, now: NOW });
  assert.equal(obligation.reason, "issuer_terms_changed");
  const conflict = currentTerms({ state: "disputed" });
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), previousTerms: previous, currentTerms: conflict, now: NOW }).reason, "issuer_terms_changed");
});

test("fresh-to-stale issuer evidence raises one review instead of silently treating old terms as current", () => {
  const previous = currentTerms();
  const stale = { ...currentTerms({ freshness: "stale" }), terms: {
    ...currentTerms({ freshness: "stale" }).terms,
    amountSchedule: { state: "stale", value: null, candidates: [], evidence: [{ snapshotRef: SNAPSHOT }] },
  } };
  const obligation = issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), previousTerms: previous, currentTerms: stale, now: NOW });
  assert.equal(obligation.reason, "issuer_terms_evidence_stale");
});
