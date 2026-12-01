import test from "node:test";
import assert from "node:assert/strict";
import {
  changeUnitDecision,
  changeUnitDecisions,
  createReturnIntent,
  internalActionDate,
  resolveDeadline,
  deadlineFromExplicitPolicy,
  resolveReturnEligibility,
  VersionConflictError,
} from "../../packages/modules/purchases/index.ts";

const ev = (id, status = "verified") => ({ evidenceId: id, sourceId: "merchant-page", capturedAt: "2026-11-26T12:00:00Z", status, sourceKind: status === "owner_asserted" ? "owner" : "merchant" });
const decision = (unitId, version = 1, state = "undecided") => ({ unitId, itemId: "item-1", ownerId: "member-a", state, version, decidedAt: null, reason: null, sourceEvidenceId: null });
const fact = (overrides = {}) => ({ id: "fact-1", itemId: "item-1", kind: "drop_off_by", date: "2026-12-05", authority: "merchant_authorization", scopeMatchesItem: true, evidence: ev("deadline-evidence"), dateBasis: "authorization", timezone: "America/Chicago", ...overrides });

test("PR033, PR034 and PR035 decision edits use optimistic versions and separate units", () => {
  const changed = changeUnitDecision(decision("u1"), { unitId: "u1", expectedVersion: 1, state: "keep", actorId: "member-a", decidedAt: "2026-11-26T13:00:00Z" }, new Set());
  assert.equal(changed.state, "keep");
  assert.equal(changed.version, 2);
  assert.equal(changed.ownerId, "member-a");
  const twoUnits = changeUnitDecisions([decision("u1"), decision("u2")], [
    { unitId: "u1", expectedVersion: 1, state: "return", actorId: "member-a", decidedAt: "2026-11-26T13:00:00Z", reason: "unwanted" },
    { unitId: "u2", expectedVersion: 1, state: "keep", actorId: "member-a", decidedAt: "2026-11-26T13:00:00Z" },
  ], new Set());
  assert.deepEqual(twoUnits.map((item) => item.state), ["return", "keep"]);
  assert.throws(() => changeUnitDecision(decision("u1"), { unitId: "u1", expectedVersion: 0, state: "keep", actorId: "member-a", decidedAt: "x" }, new Set()), VersionConflictError);
});

test("PR036 batch decision validates all rows before returning a mutation set", () => {
  assert.throws(() => changeUnitDecisions([decision("u1"), decision("u2")], [
    { unitId: "u1", expectedVersion: 1, state: "keep", actorId: "member-a", decidedAt: "x" },
    { unitId: "u2", expectedVersion: 5, state: "keep", actorId: "member-a", decidedAt: "x" },
  ], new Set()), VersionConflictError);
  assert.throws(() => changeUnitDecisions([decision("u1")], [
    { unitId: "u1", expectedVersion: 1, state: "return", actorId: "member-a", decidedAt: "x" },
  ], new Set()), /reason or explicit ambiguity confirmation/);
  assert.throws(() => changeUnitDecision(decision("u1", 2, "return"), { unitId: "u1", expectedVersion: 2, state: "keep", actorId: "member-a", decidedAt: "x" }, new Set(["u1"])), /active return allocation/);
});

test("PR063 and PR066 return intent is persisted as intent and never submits a merchant action", () => {
  const result = createReturnIntent({
    id: "intent-1", ownerId: "member-a", unitIds: ["u1"], decisions: [decision("u1")], expectedVersions: { u1: 1 }, reason: "unwanted", desiredOutcome: "refund", createdAt: "2026-11-26T13:00:00Z", confirmAmbiguous: false,
  }, new Set());
  assert.equal(result.intent.state, "intent");
  assert.equal(result.intent.externalActionSubmitted, false);
  assert.equal(result.decisions[0].state, "return");
  assert.equal(result.decisions[0].version, 2);
  assert.throws(() => createReturnIntent({
    id: "intent-2", ownerId: "member-a", unitIds: ["u1"], decisions: [result.decisions[0]], expectedVersions: { u1: 2 }, reason: "duplicate", desiredOutcome: "refund", createdAt: "now", confirmAmbiguous: true,
  }, new Set(["u1"])), /already has an active return allocation/);
});

test("PR044 missing item deadline stays unknown; generic guidance stays an estimate", () => {
  assert.equal(resolveDeadline("item-1", "drop_off_by", [], "2026-11-01").state, "unknown");
  const generic = resolveDeadline("item-1", "drop_off_by", [fact({ authority: "generic_guidance", evidence: ev("generic", "unverified") })], "2026-11-01");
  assert.equal(generic.state, "estimated");
  assert.equal(generic.date, "2026-12-05");
  assert.equal(generic.reason, "Source is not item-specific verified evidence");
  assert.equal(internalActionDate(generic, 3), "2026-12-02");
});

test("PR044 and PR056: an owner-cited item date remains estimated until authorized source verification", () => {
  const reported = resolveDeadline("item-1", "drop_off_by", [fact({
    authority: "owner_assertion",
    evidence: ev("owner-source", "owner_asserted"),
    date: "2026-12-05",
    dateBasis: "delivery",
  })], "2026-11-01");
  assert.equal(reported.state, "estimated");
  assert.equal(reported.date, "2026-12-05");
  assert.equal(reported.dateBasis, "delivery");
  assert.equal(reported.reason, "Source is not item-specific verified evidence");
});

test("PR048 and PR059 keep request and drop-off date-only obligations distinct when timezone is unknown", () => {
  const request = resolveDeadline("item-1", "request_by", [fact({ id: "request-fact", kind: "request_by", date: "2026-12-01" })], null);
  const dropoff = resolveDeadline("item-1", "drop_off_by", [fact({ id: "dropoff-fact", kind: "drop_off_by", date: "2026-12-05", timezone: null })], null);
  assert.deepEqual({ request: request.date, requestBasis: request.dateBasis }, { request: "2026-12-01", requestBasis: "authorization" });
  assert.deepEqual({ dropoff: dropoff.date, timezone: dropoff.timezone }, { dropoff: "2026-12-05", timezone: null });
  assert.equal(request.date === dropoff.date, false);
});

test("PR044, PR055 and PR059 higher-priority conflicting authorization dates remain disputed", () => {
  const result = resolveDeadline("item-1", "drop_off_by", [fact(), fact({ id: "fact-2", date: "2026-12-06", evidence: ev("deadline-2") })], "2026-11-01");
  assert.equal(result.state, "disputed");
  assert.equal(result.date, null);
  assert.deepEqual(result.evidenceIds, ["deadline-evidence", "deadline-2"]);
});

test("PR047, PR056 and PR058 exact policy offsets preserve date basis and use calendar dates", () => {
  const result = deadlineFromExplicitPolicy({ itemId: "item-1", startDate: "2026-11-01", startBasis: "delivery", exactOffsetDays: 29, timezone: "America/Chicago", evidenceId: "policy-1", evidenceStatus: "verified", scopeMatchesItem: true }, "request_by");
  assert.deepEqual({ state: result.state, date: result.date, dateBasis: result.dateBasis, timezone: result.timezone }, { state: "confirmed", date: "2026-11-30", dateBasis: "delivery", timezone: "America/Chicago" });
  assert.equal(deadlineFromExplicitPolicy({ itemId: "item-1", startDate: "2026-11-01", startBasis: "purchase", exactOffsetDays: 1, timezone: null, evidenceId: "generic", evidenceStatus: "unverified", scopeMatchesItem: false }, "ship_by").date, null);
});

test("PR046 eligibility remains unknown or estimated without exact verified item evidence", () => {
  assert.equal(resolveReturnEligibility("item-1", []).state, "unknown");
  assert.equal(resolveReturnEligibility("item-1", [{ itemId: "item-1", state: "eligible", reason: null, exactItemScope: true, evidence: ev("estimate", "unverified") }]).state, "estimated");
  assert.equal(resolveReturnEligibility("item-1", [
    { itemId: "item-1", state: "eligible", reason: null, exactItemScope: true, evidence: ev("yes") },
    { itemId: "item-1", state: "ineligible", reason: "final sale", exactItemScope: true, evidence: ev("no") },
  ]).state, "disputed");
});
