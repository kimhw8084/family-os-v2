const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function exactCandidate(candidates, kind) {
  const matching = candidates.filter((candidate) => candidate.kind === kind &&
    candidate.matchScope === "exact_order_reference_unique_item_asin" &&
    candidate.status === "unverified" && candidate.sourceCoverage === "unknown" &&
    validDate(candidate.date) && typeof candidate.evidenceArtifactRef === "string" && candidate.evidenceArtifactRef.length > 0);
  const dates = new Set(matching.map((candidate) => candidate.date));
  if (dates.size !== 1) return null;
  return matching.sort((left, right) => String(right.capturedAt).localeCompare(String(left.capturedAt)) ||
    left.evidenceArtifactRef.localeCompare(right.evidenceArtifactRef))[0];
}

function selectedCandidate(candidates, kind, date, evidenceArtifactRef) {
  const matching = candidates.filter((candidate) => candidate.kind === kind &&
    candidate.status === "unverified" && candidate.sourceCoverage === "unknown" &&
    validDate(candidate.date) && typeof candidate.evidenceArtifactRef === "string" && candidate.evidenceArtifactRef.length > 0);
  const dates = new Set(matching.map((candidate) => candidate.date));
  if (dates.size !== 1 || !dates.has(date)) return null;
  return exactCandidate(candidates, kind) ??
    matching.find((candidate) => candidate.evidenceArtifactRef === evidenceArtifactRef) ??
    matching.sort((left, right) => String(right.capturedAt).localeCompare(String(left.capturedAt)) ||
      left.evidenceArtifactRef.localeCompare(right.evidenceArtifactRef))[0];
}

function candidateSignature(candidates, kind) {
  return JSON.stringify(candidates.filter((candidate) => candidate.kind === kind)
    .map(({ date, evidenceArtifactRef, capturedAt, source, matchScope, status, sourceCoverage }) =>
      ({ date, evidenceArtifactRef, capturedAt, source, matchScope, status, sourceCoverage }))
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));
}

export function initialReturnDateDraft(candidates) {
  const authorization = exactCandidate(candidates, "authorization");
  const deadline = exactCandidate(candidates, "completion_deadline");
  return {
    returnAuthorizedOn: authorization?.date ?? "",
    returnAuthorizedEvidenceRef: authorization?.evidenceArtifactRef ?? "",
    returnCompletionDeadline: deadline?.date ?? "",
    returnCompletionEvidenceRef: deadline?.evidenceArtifactRef ?? "",
    returnAuthorizedDateOrigin: authorization ? "candidate" : "empty",
    returnAuthorizedEvidenceOrigin: authorization ? "candidate" : "empty",
    returnCompletionDateOrigin: deadline ? "candidate" : "empty",
    returnCompletionEvidenceOrigin: deadline ? "candidate" : "empty",
    returnDateCandidateSignatures: {
      authorization: candidateSignature(candidates, "authorization"),
      completion_deadline: candidateSignature(candidates, "completion_deadline"),
    },
    returnDatesReviewed: false,
  };
}

/** Keep owner-edited values, but reconcile candidate-derived values against the newest evidence set. */
export function reconcileReturnDateDraft(draft, candidates) {
  const current = draft ?? initialReturnDateDraft(candidates);
  const next = { ...current, returnDateCandidateSignatures: { ...current.returnDateCandidateSignatures } };
  let invalidated = false;

  for (const [kind, dateKey, evidenceKey, dateOriginKey, evidenceOriginKey] of [
    ["authorization", "returnAuthorizedOn", "returnAuthorizedEvidenceRef", "returnAuthorizedDateOrigin", "returnAuthorizedEvidenceOrigin"],
    ["completion_deadline", "returnCompletionDeadline", "returnCompletionEvidenceRef", "returnCompletionDateOrigin", "returnCompletionEvidenceOrigin"],
  ]) {
    const signature = candidateSignature(candidates, kind);
    const priorSignature = next.returnDateCandidateSignatures[kind];
    const candidate = selectedCandidate(candidates, kind, next[dateKey], next[evidenceKey]);
    if (priorSignature !== signature) invalidated = true;

    if (next[dateOriginKey] === "candidate") {
      if (candidate) next[dateKey] = candidate.date;
      else { next[dateKey] = ""; next[dateOriginKey] = "empty"; invalidated = true; }
    }
    if (next[evidenceOriginKey] === "candidate") {
      if (candidate && (next[dateOriginKey] !== "owner" || next[dateKey] === candidate.date)) {
        next[evidenceKey] = candidate.evidenceArtifactRef;
      } else {
        next[evidenceKey] = "";
        next[evidenceOriginKey] = "empty";
        invalidated = true;
      }
    }
    next.returnDateCandidateSignatures[kind] = signature;
  }

  if (invalidated) next.returnDatesReviewed = false;
  return next;
}
