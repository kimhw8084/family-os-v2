import test from "node:test";
import assert from "node:assert/strict";
import { initialReturnDateDraft, reconcileReturnDateDraft } from "../../packages/modules/purchases/return-date-draft.mjs";

const candidate = (overrides = {}) => ({
  kind: "completion_deadline", date: "2026-12-04", source: "gmail", accountLabel: "Synthetic mailbox",
  evidenceArtifactRef: "artifact-a", capturedAt: "2026-12-01T12:00:00.000Z", status: "unverified",
  sourceCoverage: "unknown", matchScope: "exact_order_reference_unique_item_asin", ...overrides,
});

test("a new conflicting source fact clears candidate-derived date and evidence before save", () => {
  const initial = initialReturnDateDraft([candidate()]);
  initial.returnDatesReviewed = true;
  const current = reconcileReturnDateDraft(initial, [candidate(), candidate({
    source: "outlook", date: "2026-12-05", evidenceArtifactRef: "artifact-b", capturedAt: "2026-12-02T12:00:00.000Z",
  })]);
  assert.equal(current.returnCompletionDeadline, "");
  assert.equal(current.returnCompletionEvidenceRef, "");
  assert.equal(current.returnCompletionDateOrigin, "empty");
  assert.equal(current.returnCompletionEvidenceOrigin, "empty");
  assert.equal(current.returnDatesReviewed, false);
});

test("a user-edited date survives new source conflict while stale candidate evidence and review are cleared", () => {
  const initial = initialReturnDateDraft([candidate()]);
  initial.returnCompletionDeadline = "2026-12-03";
  initial.returnCompletionDateOrigin = "owner";
  initial.returnDatesReviewed = true;
  const current = reconcileReturnDateDraft(initial, [candidate(), candidate({
    source: "outlook", date: "2026-12-05", evidenceArtifactRef: "artifact-b",
  })]);
  assert.equal(current.returnCompletionDeadline, "2026-12-03");
  assert.equal(current.returnCompletionEvidenceRef, "");
  assert.equal(current.returnCompletionEvidenceOrigin, "empty");
  assert.equal(current.returnDatesReviewed, false);
});

test("an explicitly selected order-matched email date survives its draft but clears if new dates conflict", () => {
  const original = [{ ...candidate({ date: "2026-12-04", artifact: "a" }), matchScope: "exact_order_reference_item_unmatched" }];
  const initial = initialReturnDateDraft(original);
  assert.equal(initial.returnCompletionDeadline, "");
  const selected = reconcileReturnDateDraft({
    ...initial,
    returnCompletionDeadline: "2026-12-04",
    returnCompletionEvidenceRef: "a",
    returnCompletionDateOrigin: "candidate",
    returnCompletionEvidenceOrigin: "candidate",
  }, original);
  assert.equal(selected.returnCompletionDeadline, "2026-12-04");
  assert.equal(selected.returnCompletionEvidenceRef, original[0].evidenceArtifactRef);

  const conflicted = reconcileReturnDateDraft(selected, [
    ...original,
    { ...candidate({ date: "2026-12-06", artifact: "b" }), matchScope: "exact_order_reference_item_unmatched" },
  ]);
  assert.equal(conflicted.returnCompletionDeadline, "");
  assert.equal(conflicted.returnCompletionEvidenceRef, "");
  assert.equal(conflicted.returnDatesReviewed, false);
});

test("a refreshed unique candidate updates candidate-derived fields and selects the freshest corroborating evidence", () => {
  const initial = initialReturnDateDraft([candidate()]);
  const current = reconcileReturnDateDraft(initial, [candidate({
    source: "outlook", evidenceArtifactRef: "artifact-b", capturedAt: "2026-12-03T12:00:00.000Z",
  }), candidate({ evidenceArtifactRef: "artifact-a", capturedAt: "2026-12-01T12:00:00.000Z" })]);
  assert.equal(current.returnCompletionDeadline, "2026-12-04");
  assert.equal(current.returnCompletionEvidenceRef, "artifact-b");
  assert.equal(current.returnDatesReviewed, false);
});
