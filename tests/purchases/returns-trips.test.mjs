import test from "node:test";
import assert from "node:assert/strict";
import {
  addPackageReceipt,
  artifactAccessState,
  createReturnPackage,
  planReturnTrip,
  recordMerchantAuthorization,
  recordOwnerSubmittedReturnRequest,
  recordPackageProgress,
  recordReturnArtifact,
  replaceTrackingNumber,
  returnCompletion,
  routeIsCurrent,
  updateAuthorizationState,
} from "../../packages/modules/purchases/index.ts";

const ev = (id, sourceKind = "merchant", status = "verified") => ({ evidenceId: id, sourceId: `${sourceKind}-source`, sourceKind, capturedAt: "2026-11-26T12:00:00Z", status });
const method = (authorizationId, methodId, network, selectedByOwner = true, feeMinor = 0) => ({
  methodId, authorizationId, name: network, network, kind: "drop_off", feeMinor, feeCurrency: "USD", packageRequired: false,
  labelRequired: false, packagingInstructions: [], availableFrom: "2026-11-01", availableTo: "2026-12-31",
  evidence: ev(`method-${methodId}`), selectedByOwner, selectedEvidenceId: selectedByOwner ? `selected-${methodId}` : null,
});
const auth = (id, itemUnitIds, methods = []) => ({
  id, merchantReturnId: `M-${id}`, state: "authorized", version: 2, itemUnitIds, methods, authorizedAt: "2026-11-26T12:00:00Z",
  requestBy: null, shipBy: null, receiveBy: null, evidenceIds: ["authorization-evidence", ...methods.flatMap((x) => [x.evidence.evidenceId, x.selectedEvidenceId].filter(Boolean))], artifacts: [], externalActionSubmitted: false,
});
const packageFor = (id, authorization, itemUnitIds, methodId) => createReturnPackage({ id, authorization, itemUnitIds, methodId }, []);

test("PR063, PR066 and PR068 owner submission remains separate from merchant authorization", () => {
  const initial = { ...auth("r1", ["u1"], []), state: "intent", merchantReturnId: null, version: 1 };
  const ownerSubmitted = recordOwnerSubmittedReturnRequest(initial, 1, "member-a", "2026-11-26T13:00:00Z");
  assert.equal(ownerSubmitted.state, "requested_by_owner");
  assert.equal(ownerSubmitted.externalActionSubmitted, false);
  assert.equal(ownerSubmitted.merchantReturnId, null);
  const authorized = recordMerchantAuthorization(ownerSubmitted, 2, {
    merchantReturnId: "RET-1", authorizedAt: "2026-11-26T14:00:00Z", evidence: ev("auth-proof"),
    methods: [method("r1", "ups", "UPS", false)],
  });
  assert.equal(authorized.state, "authorized");
  assert.equal(authorized.merchantReturnId, "RET-1");
  assert.equal(authorized.externalActionSubmitted, false);
  assert.throws(() => recordMerchantAuthorization(ownerSubmitted, 2, { merchantReturnId: "RET-1", authorizedAt: "x", evidence: ev("weak", "owner", "owner_asserted"), methods: [method("r1", "ups", "UPS", false)] }), /verified imported evidence/);
});

test("PR069, PR070 and PR079 require an owner-selected evidenced method before making a package", () => {
  const unresolved = auth("r2", ["u2"], [method("r2", "kohls", "Kohl's", false)]);
  assert.throws(() => packageFor("p2", unresolved, ["u2"], "kohls"), /owner must select/);
  const selected = auth("r2", ["u2"], [method("r2", "kohls", "Kohl's", true)]);
  const pkg = packageFor("p2", selected, ["u2"], "kohls");
  assert.equal(pkg.progress, "unprepared");
  assert.equal(pkg.locationId, null);
  assert.equal(pkg.itemUnitIds.length, 1);
  assert.equal(pkg.trackingNumberHistory.length, 0);
});

test("PR073 and PR080 terminal authorization invalidates access; no fabricated QR is accepted", () => {
  const current = auth("r3", ["u3"], [method("r3", "mail", "Mail", true)]);
  const pkg = packageFor("p3", current, ["u3"], "mail");
  const synthetic = { artifactId: "demo", authorizationId: current.id, packageId: pkg.id, kind: "merchant_qr", imported: true, synthetic: true, validUntil: "2026-12-31T23:59:00Z", revokedAt: null, evidenceId: "fake" };
  assert.equal(artifactAccessState(synthetic, current, pkg, "2026-11-26T15:00:00Z").allowed, false);
  const artifact = { ...synthetic, artifactId: "real", synthetic: false, evidenceId: "qr-evidence" };
  const attached = recordReturnArtifact(current, current.version, artifact, ev("qr-evidence", "merchant"), pkg);
  assert.equal(artifactAccessState(artifact, attached, pkg, "2026-11-26T15:00:00Z").allowed, true);
  assert.equal(artifactAccessState(artifact, attached, pkg, "2027-01-01T00:00:00Z").reason, "Artifact has expired");
  const superseded = updateAuthorizationState(attached, attached.version, "superseded", ev("superseded-proof"));
  assert.equal(artifactAccessState(artifact, superseded, pkg, "2026-11-26T15:00:00Z").allowed, false);
});

test("PR109, PR110 and PR116 human drop-off assertion cannot be upgraded without source evidence", () => {
  const authorization = auth("r4", ["u4"], [method("r4", "ups", "UPS", true)]);
  const pkg = packageFor("p4", authorization, ["u4"], "ups");
  const prepared = recordPackageProgress(pkg, "prepared", "2026-11-26T14:00:00Z", ev("pack-checklist", "owner", "owner_asserted"));
  const loaded = recordPackageProgress(prepared, "loaded", "2026-11-26T14:10:00Z", ev("loaded", "owner", "owner_asserted"));
  const dropped = recordPackageProgress(loaded, "dropped_asserted", "2026-11-26T14:30:00Z", ev("drop-claim", "owner", "owner_asserted"));
  assert.equal(dropped.progress, "dropped_asserted");
  assert.throws(() => recordPackageProgress(dropped, "accepted_evidenced", "2026-11-26T14:31:00Z", ev("photo", "owner", "owner_asserted")), /requires carrier or merchant evidence/);
  const accepted = recordPackageProgress(dropped, "accepted_evidenced", "2026-11-26T15:00:00Z", ev("carrier-receipt", "carrier"));
  assert.equal(accepted.progress, "accepted_evidenced");
  assert.equal(recordPackageProgress(accepted, "accepted_evidenced", "2026-11-26T15:00:00Z", ev("carrier-receipt", "carrier")), accepted);
  assert.throws(() => recordPackageProgress(accepted, "merchant_received", "2026-11-27T00:00:00Z", ev("carrier-delivered", "carrier")), /merchant source evidence/);
  assert.equal(returnCompletion({ packages: [accepted], refundsResolved: true, replacementResolved: true, ownerAcceptedDiscrepancyReason: null }).complete, false);
});

test("PR113, PR115 and PR124 receipts are linked to one package and tracking corrections retain history", () => {
  const authorization = auth("r5", ["u5"], [method("r5", "ups", "UPS", true)]);
  let pkg = packageFor("p5", authorization, ["u5"], "ups");
  pkg = replaceTrackingNumber(pkg, "1Z-OLD", pkg.version, ev("tracking-old", "owner", "owner_asserted"));
  pkg = replaceTrackingNumber(pkg, "1Z-NEW", pkg.version, ev("tracking-new", "carrier"));
  assert.deepEqual(pkg.trackingNumberHistory.map((row) => [row.trackingNumber, row.active]), [["1Z-OLD", false], ["1Z-NEW", true]]);
  assert.throws(() => addPackageReceipt(pkg, ev("receipt-mismatch", "owner", "owner_asserted"), "WRONG"), /does not match/);
  const withReceipt = addPackageReceipt(pkg, ev("receipt-photo", "owner", "owner_asserted"), "1Z-NEW");
  assert.equal(withReceipt.progress, "unprepared");
  assert.deepEqual(withReceipt.receiptEvidenceIds, ["receipt-photo"]);
});

function methodFor(authorizationId, methodId, selected = false, feeMinor = 0) {
  return method(authorizationId, methodId, methodId, selected, feeMinor);
}
function makeTripPackage(id, methodIds, options = {}) {
  const methods = methodIds.map((methodId) => methodFor(id, methodId, options.selected ?? false, options.fees?.[methodId] ?? 0));
  const authorization = auth(id, [`${id}-unit`], methods);
  const pkg = { id: `pkg-${id}`, authorizationId: id, itemUnitIds: [`${id}-unit`], methodId: methodIds[0], locationId: null, progress: "unprepared", version: 1, trackingNumber: null, trackingNumberHistory: [], trackingHistory: [], receiptEvidenceIds: [], active: true };
  const deadlineState = options.deadline?.state ?? "confirmed";
  const deadline = {
    itemId: `${id}-unit`, kind: "drop_off_by", state: deadlineState,
    date: options.deadline?.date ?? (deadlineState === "confirmed" ? "2026-12-01" : null),
    dateBasis: deadlineState === "confirmed" ? "authorization" : null,
    timezone: deadlineState === "confirmed" ? "America/Chicago" : null,
    evidenceIds: deadlineState === "confirmed" ? [`deadline-${id}`] : [],
    factIds: deadlineState === "confirmed" ? [`deadline-fact-${id}`] : [],
    reason: null,
  };
  return { package: pkg, authorization, deadline, packagingReady: true, packagingEffortPoints: options.effort ?? 1, refundRiskPoints: options.risk ?? 1 };
}
function loc(id, eligiblePairs, minutes, travelFeeMinor = 0, open = true) {
  return { id, name: id, currency: "USD", verifiedOpenOnPlanDate: open, travelMinutes: minutes, travelFeeMinor, travelEvidenceId: `route-${id}`, travelEvidence: ev(`route-${id}`, "owner", "owner_asserted"), openingEvidence: open === true ? ev(`open-${id}`) : null, eligibility: eligiblePairs.map(([packageId, methodId, state = "eligible"]) => ({ packageId: `pkg-${packageId}`, methodId, state, evidence: ev(`eligible-${packageId}-${methodId}`) })) };
}
const weights = { currency: "USD", plannedDate: "2026-11-26", feeWeight: 2, timeWeight: 1, effortWeight: 1, refundRiskWeight: 1 };

test("Trip optimizer uses evidenced authorization/location pairs and groups stops without merging packages", () => {
  const a = makeTripPackage("A", ["UPS1"]);
  const b = makeTripPackage("B", ["KOHLS1"]);
  const c = makeTripPackage("C", ["UPS1", "KOHLS1"]);
  const locations = [loc("UPS1", [["A", "UPS1"], ["C", "UPS1"]], 10), loc("KOHLS1", [["B", "KOHLS1"], ["C", "KOHLS1"]], 12)];
  const result = planReturnTrip([a, b, c], locations, weights);
  assert.equal(result.state, "planned");
  assert.equal(result.search, "exact");
  assert.equal(result.frontierComplete, true);
  const minimumStops = Math.min(...result.options.map((item) => item.stopCount));
  assert.equal(minimumStops, 2);
  const plan = result.options.find((item) => item.stopCount === 2);
  assert.equal(plan.packageCount, 3);
  assert.equal(plan.assignments.length, 3);
  assert.equal(plan.assignments.every((item) => item.separatePackage), true);
  assert.equal(plan.readyForOwnerTrip, false);
  assert.equal(plan.externalActionSubmitted, false);
  assert.equal(routeIsCurrent(plan, [a.package, b.package, c.package], [a.authorization, b.authorization, c.authorization]), false);
});

test("PR082, PR089 and PR090 unknown eligibility, hours or deadline cannot enter the feasible set", () => {
  const a = makeTripPackage("A", ["UPS1"], { deadline: { state: "unknown", date: null } });
  const result = planReturnTrip([a], [loc("UPS1", [["A", "UPS1"]], 10)], weights);
  assert.equal(result.state, "no_feasible_plan");
  assert.match(result.blockers[0].reason, /deadline.*not_confirmed/);
  const b = makeTripPackage("B", ["UPS1"]);
  const unknownLocation = loc("UPS1", [["B", "UPS1", "unknown"]], 10);
  assert.equal(planReturnTrip([b], [unknownLocation], weights).state, "no_feasible_plan");
  assert.equal(planReturnTrip([b], [loc("UPS1", [["B", "UPS1"]], 10, 0, null)], weights).state, "no_feasible_plan");
});

test("Authorized method availability window is mandatory for a return-trip assignment", () => {
  const outsideWindow = makeTripPackage("WINDOW", ["UPS1"]);
  outsideWindow.authorization.methods[0].availableFrom = "2026-11-27";
  const result = planReturnTrip([outsideWindow], [loc("UPS1", [["WINDOW", "UPS1"]], 10)], weights);
  assert.equal(result.state, "no_feasible_plan");
  assert.match(result.blockers[0].reason, /authorized_method_unavailable_on_planned_date/);

  const unknownWindow = makeTripPackage("UNKNOWN-WINDOW", ["UPS1"]);
  unknownWindow.authorization.methods[0].availableTo = null;
  const unknown = planReturnTrip([unknownWindow], [loc("UPS1", [["UNKNOWN-WINDOW", "UPS1"]], 10)], weights);
  assert.equal(unknown.state, "no_feasible_plan");
  assert.match(unknown.blockers[0].reason, /availability_window_unknown/);
});

test("trip feasibility requires provenance for confirmed deadline, opening hours and manual route estimates", () => {
  const a = makeTripPackage("PROVENANCE", ["UPS1"]);
  a.deadline.evidenceIds = [];
  assert.equal(planReturnTrip([a], [loc("UPS1", [["PROVENANCE", "UPS1"]], 10)], weights).state, "no_feasible_plan");

  const b = makeTripPackage("NO-OPEN-EVIDENCE", ["UPS1"]);
  const noOpening = loc("UPS1", [["NO-OPEN-EVIDENCE", "UPS1"]], 10);
  noOpening.openingEvidence = null;
  assert.equal(planReturnTrip([b], [noOpening], weights).state, "no_feasible_plan");

  const c = makeTripPackage("NO-ROUTE-EVIDENCE", ["UPS1"]);
  const noRouteEvidence = loc("UPS1", [["NO-ROUTE-EVIDENCE", "UPS1"]], 10);
  noRouteEvidence.travelEvidence = null;
  assert.equal(planReturnTrip([c], [noRouteEvidence], weights).state, "no_feasible_plan");
});

test("PR079 trip readiness requires an owner-selected method while a route remains a proposal", () => {
  const a = makeTripPackage("A", ["UPS1"], { selected: true });
  const location = loc("UPS1", [["A", "UPS1"]], 8, 0);
  const result = planReturnTrip([a], [location], weights);
  assert.equal(result.state, "planned");
  assert.equal(result.options[0].readyForOwnerTrip, true);
  assert.equal(result.options[0].status, "proposed");
  assert.equal(result.options[0].externalActionSubmitted, false);
  assert.equal(routeIsCurrent(result.options[0], [a.package], [a.authorization]), true);
});

test("PR081 optimizer ignores a location method that is absent from the merchant authorization", () => {
  const a = makeTripPackage("A", ["UPS1"]);
  const result = planReturnTrip([a], [
    loc("UPS1", [["A", "UPS1"]], 10),
    loc("UNAUTHORIZED", [["A", "UNAUTHORIZED"]], 1),
  ], weights);
  assert.equal(result.state, "planned");
  assert.deepEqual(result.options.flatMap((item) => item.assignments.map((assignment) => assignment.methodId)), ["UPS1"]);
  assert.equal(result.excludedCandidates.some((item) => item.methodId === "UPS1" && item.locationId === "UNAUTHORIZED"), true);
});

test("PR093 and PR096 returns a nondominated route choice and stops on its work bound", () => {
  const a = makeTripPackage("A", ["CHEAP", "FAST"], { fees: { CHEAP: 0, FAST: 100 } });
  const locations = [loc("CHEAP", [["A", "CHEAP"]], 30, 0), loc("FAST", [["A", "FAST"]], 5, 0)];
  const result = planReturnTrip([a], locations, { ...weights, feeWeight: 1, timeWeight: 1 });
  assert.equal(result.options.length, 2);
  assert.deepEqual(new Set(result.options.map((item) => item.assignments[0].methodId)), new Set(["CHEAP", "FAST"]));
  const incomplete = planReturnTrip([a, makeTripPackage("B", ["CHEAP", "FAST"]), makeTripPackage("C", ["CHEAP", "FAST"])], locations.concat([
    loc("CHEAP", [["B", "CHEAP"], ["C", "CHEAP"]], 30, 0), loc("FAST", [["B", "FAST"], ["C", "FAST"]], 5, 0),
  ]), { ...weights, maxSearchNodes: 1 });
  assert.equal(incomplete.state, "search_incomplete");
  assert.equal(incomplete.search, "bounded");
  assert.equal(incomplete.frontierComplete, false);
});
