import test from "node:test";
import assert from "node:assert/strict";
import { issuerBenefitReviewObligation } from "../../packages/modules/wallet/issuer-benefit-review.mjs";
import { issuerBenefitScheduleScope } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";

const NOW = "2026-12-07T12:00:00.000Z";
const REF = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SNAPSHOT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const URL = "https://www.americanexpress.com/us/credit-cards/card/platinum/";

function currentTerms({ amount = "12000", cadence = "calendar_annual", state = "observed_unconfirmed", freshness = "fresh", effectiveFrom = "2026-01-01", effectiveTo = "2027-12-31", scope = undefined, activationDeadline = null } = {}) {
  const field = (value) => ({ state: "observed_unconfirmed", value, candidates: [value], evidence: [{ snapshotRef: SNAPSHOT }], reason: "Synthetic exact official source fixture." });
  const unknown = { state: "unknown", value: null, candidates: [], evidence: [], reason: "Synthetic source does not state a deadline." };
  return {
    sources: [{ snapshotRef: SNAPSHOT, url: URL, matchedBenefit: true, freshness, editionFreshness: "fresh" }],
    terms: {
      amountSchedule: state === "disputed"
        ? { state, value: null, candidates: [{ amountMinor: amount }, { amountMinor: "8500" }], evidence: [{ snapshotRef: SNAPSHOT }] }
        : { state, value: state === "observed_unconfirmed" ? [{ amountMinor: amount, currency: "USD", kind: "statement_credit", cadence, ...(scope ? { scope } : {}) }] : null, candidates: [], evidence: [{ snapshotRef: SNAPSHOT }] },
      effectiveFrom: field(effectiveFrom), effectiveTo: field(effectiveTo), enrollmentRequirement: field("required"),
      enrollmentDeadline: activationDeadline === null ? unknown : field(activationDeadline),
    },
  };
}

const benefit = (overrides = {}) => ({ ownerConfirmedTerms: true, capMinor: 12_000, amountKind: "statement_credit", cadence: "calendar_annual", scope: "account", enrollmentRequirement: "required", effectiveFrom: "2026-01-01", effectiveTo: "2027-12-31", ...overrides });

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

test("an exact current credit amount mismatch creates review when its cadence is not source-resolved", () => {
  const terms = currentTerms();
  const sourceField = (value) => ({ state: "observed_unconfirmed", value, candidates: [value], evidence: [{ snapshotRef: SNAPSHOT }] });
  terms.terms.amountSchedule = { state: "unknown", value: null, candidates: [], evidence: [], reason: "Cadence not resolved." };
  terms.terms.amountMinor = sourceField("13000");
  terms.terms.amountKind = sourceField("statement_credit");
  terms.terms.currency = sourceField("USD");

  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), currentTerms: terms, now: NOW })?.reason,
    "issuer_terms_differ_from_confirmed_rule",
    "an amount change is surfaced even when insufficient evidence prevents using it as an allowance schedule");
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit({ capMinor: 13_000 }), currentTerms: terms, now: NOW }), null,
    "a matching amount candidate alone does not generate owner work when its unresolved cadence adds no new discrepancy");

  terms.terms.currency.evidence = [{ snapshotRef: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }];
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), currentTerms: terms, now: NOW }), null,
    "an amount cannot be compared across unrelated snapshot provenance");
});

test("a first current source raises review for unmodeled benefit clauses and an initial schedule conflict", () => {
  const terms = currentTerms();
  terms.terms.merchantConstraints = {
    state: "observed_unconfirmed", value: ["Direct purchases only"], candidates: [],
    evidence: [{ snapshotRef: SNAPSHOT }],
  };
  terms.terms.exclusions = {
    state: "observed_unconfirmed", value: ["Third-party purchases are excluded"], candidates: [],
    evidence: [{ snapshotRef: SNAPSHOT }],
  };
  const details = issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), currentTerms: terms, now: NOW });
  assert.equal(details.reason, "issuer_terms_details_need_review");
  assert.match(details.obligationKey, /^issuer-benefit-review:[a-f0-9]{64}$/);

  const conflict = issuerBenefitReviewObligation({
    benefitRef: REF, benefit: benefit(), currentTerms: currentTerms({ state: "disputed" }), now: NOW,
  });
  assert.equal(conflict?.reason, "issuer_terms_details_need_review",
    "an initial same-source schedule conflict is owner-visible even when the saved allowance matches one candidate");

  const unrelatedSnapshot = currentTerms();
  unrelatedSnapshot.terms.exclusions = {
    state: "observed_unconfirmed", value: ["Third-party purchases are excluded"], candidates: [],
    evidence: [{ snapshotRef: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }],
  };
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), currentTerms: unrelatedSnapshot, now: NOW }), null,
    "unrelated snapshot evidence cannot create an issuer review obligation");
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

test("an effective source change to only the activation deadline creates a distinct owner review", () => {
  const previous = currentTerms({ activationDeadline: "2026-12-14" });
  const changed = currentTerms({ activationDeadline: "2026-12-21" });
  const obligation = issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), previousTerms: previous, currentTerms: changed, now: NOW });
  assert.equal(obligation.reason, "issuer_terms_changed");
  assert.equal(issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), previousTerms: previous, currentTerms: previous, now: NOW }), null,
    "an unchanged deadline replay creates no task");
  const competingDeadline = currentTerms({ activationDeadline: "2026-12-22" });
  assert.notEqual(obligation.obligationKey,
    issuerBenefitReviewObligation({ benefitRef: REF, benefit: benefit(), previousTerms: previous, currentTerms: competingDeadline, now: NOW }).obligationKey,
    "a deadline-only revision gets its own replay-safe action identity");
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
