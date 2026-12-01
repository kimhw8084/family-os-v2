import test from "node:test";
import assert from "node:assert/strict";
import { buildClosureReview, closureReadiness, CLOSURE_OWNER_CONFIRMATION } from "../../packages/modules/wallet/src/closure-review.ts";

const recordRef = "8ba975ae-33b3-4a53-8da7-055df76f97a4";
const accountRef = "1cf83d61-b22d-45e7-bf21-dbf1ab8f7eac";
const now = "2026-11-27T18:00:00.000Z";

function review(overrides = {}) {
  return buildClosureReview({
    recordRef, accountRef, now, asOf: "2026-11-27",
    accountTerms: { status: "confirmed", sourceLabel: "Synthetic account agreement", sourceEvidenceRef: "https://issuer.example/terms", asOf: "2026-11-26", ownerConfirmed: true },
    obligations: [], ownerConfirmation: CLOSURE_OWNER_CONFIRMATION, ...overrides,
  });
}

test("W-T-R217/R221/R223/R224/R225/R226/R227: unresolved account obligations block the owner checklist", () => {
  const source = { status: "confirmed", sourceLabel: "Synthetic terms", sourceEvidenceRef: "https://issuer.example/terms", asOf: "2026-11-26", ownerConfirmed: true };
  const unresolved = ["bonus", "reward_balance", "reservation", "claim", "recurring_charge", "refund", "payment"].map((kind, index) => ({
    id: `8ba975ae-33b3-4a53-8da7-055df76f97a${index}`,
    kind, status: "unknown", evidenceStatus: "unknown", summary: `Synthetic unresolved ${kind}`, dueOn: null,
    sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false,
  }));
  const value = review({ accountTerms: source, obligations: unresolved });
  const readiness = closureReadiness(value, []);
  assert.equal(readiness.status, "blocked");
  assert.equal(readiness.blockers.length, unresolved.length);
  assert.deepEqual(readiness.blockers.map((item) => item.kind), unresolved.map((item) => item.kind));
});

test("W-T-R233/R234: readiness requires account-specific source and explicit manual owner confirmation", () => {
  const missingConfirmation = review({ ownerConfirmation: null });
  assert.deepEqual(closureReadiness(missingConfirmation, []), {
    status: "blocked",
    blockers: [{ id: "owner-confirmation", kind: "benefit", status: "unknown", evidenceStatus: "unknown", summary: "Owner review confirmation is required before this checklist is ready for next steps", dueOn: null }],
    externalActionRequired: true,
    provenance: missingConfirmation.provenance,
  });
  const ready = review();
  assert.equal(closureReadiness(ready, []).status, "ready_for_owner_review");
  assert.equal(ready.externalAction, "none");
  assert.equal(ready.sourceCoverage, "owner_entered_only");
});

test("W-T-R230/R232: resolved manual obligations require dated owner-confirmed HTTPS evidence", () => {
  const obligation = {
    id: "9f1a817e-2685-45c8-96b3-718fb42f3fa1", kind: "benefit", status: "resolved", evidenceStatus: "confirmed",
    summary: "Synthetic final benefit reviewed", dueOn: null, sourceLabel: "Synthetic statement",
    sourceEvidenceRef: "http://issuer.example/statement", asOf: "2026-11-26", ownerConfirmed: true,
  };
  assert.throws(() => review({ obligations: [obligation] }), /Resolved obligations require/);
  const proven = review({ obligations: [{ ...obligation, sourceEvidenceRef: "https://issuer.example/statement" }] });
  assert.equal(proven.obligations[0].status, "resolved");
});

test("W-T-R236: future reviews, duplicate IDs, and untrusted confirmation text are rejected", () => {
  assert.throws(() => review({ asOf: "2026-11-28" }), /after today/);
  assert.throws(() => review({ ownerConfirmation: "yes, close it" }), /did not match/);
  const item = { id: "9f1a817e-2685-45c8-96b3-718fb42f3fa1", kind: "refund", status: "unknown", evidenceStatus: "unknown", summary: "Synthetic refund pending", dueOn: null, sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false };
  assert.throws(() => review({ obligations: [item, item] }), /Duplicate closure obligation ID/);
});
