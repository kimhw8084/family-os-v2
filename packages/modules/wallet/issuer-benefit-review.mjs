import { createHash } from "node:crypto";
import { issuerBenefitScheduleScope } from "./issuer-benefit-intelligence.mjs";

const REVIEW_FIELDS = [
  "amountKind", "amountMinor", "amountSchedule", "rewardRate", "rewardUnits", "coverageLimits", "deductibles", "currency", "cadence",
  "enrollmentRequirement", "enrollmentDeadline", "merchantConstraints", "eligibility", "exclusions", "rewardExclusions", "renewal",
  "expiration", "reversalConditions", "effectiveFrom", "effectiveTo",
];
const INITIAL_UNMODELED_FIELDS = [
  "amountKind", "rewardRate", "rewardUnits", "coverageLimits", "deductibles", "enrollmentDeadline", "merchantConstraints", "eligibility", "exclusions",
  "rewardExclusions", "renewal", "expiration", "reversalConditions", "effectiveFrom", "effectiveTo",
];

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function signature(field) {
  if (!field || typeof field !== "object") return "unknown";
  if (field.state === "observed_unconfirmed") return stable({ state: field.state, value: field.value });
  if (field.state === "disputed") return stable({ state: field.state, candidates: field.candidates ?? [] });
  return stable({ state: field.state });
}

function usableCurrentSources(terms) {
  return Array.isArray(terms?.sources) ? terms.sources.filter((source) => source?.matchedBenefit === true &&
    source.freshness === "fresh" && source.editionFreshness !== "stale" && typeof source.snapshotRef === "string") : [];
}

function evidenceUsesCurrentSource(field, sources) {
  return Array.isArray(field?.evidence) && field.evidence.some((evidence) =>
    sources.some((source) => source.snapshotRef === evidence.snapshotRef));
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function explicitlyCurrent(terms, today) {
  const from = terms?.effectiveFrom;
  const to = terms?.effectiveTo;
  if ([from, to].some((field) => field?.state === "stale" || field?.state === "disputed")) return false;
  const start = from?.state === "observed_unconfirmed" && validDate(from.value) ? from.value : null;
  const end = to?.state === "observed_unconfirmed" && validDate(to.value) ? to.value : null;
  return Boolean(start || end) && (!start || start <= today) && (!end || end >= today);
}

function initialRuleMismatch(benefit, terms, sources) {
  const scheduleField = terms?.amountSchedule;
  const schedule = scheduleField?.state === "observed_unconfirmed" && Array.isArray(scheduleField.value) && scheduleField.value.length === 1
    ? scheduleField.value[0] : null;
  const supportedCadences = new Set(["monthly", "quarterly", "semiannual", "calendar_annual", "anniversary"]);
  const fields = [];
  const exactCurrentSchedule = schedule && schedule.alternative !== true && issuerBenefitScheduleScope(schedule.scope) === benefit.scope && schedule.currency === "USD" &&
      ["statement_credit", "fee_reimbursement", "closed_loop_cash"].includes(schedule.kind) &&
      /^\d{1,12}$/.test(schedule.amountMinor) && supportedCadences.has(schedule.cadence) &&
      evidenceUsesCurrentSource(scheduleField, sources);
  if (exactCurrentSchedule) {
    const amountMinor = Number(schedule.amountMinor);
    if (Number.isSafeInteger(amountMinor) && benefit.capMinor !== amountMinor) fields.push({ field: "allowance", owner: benefit.capMinor, issuer: schedule.amountMinor });
    if (benefit.cadence !== schedule.cadence) fields.push({ field: "cadence", owner: benefit.cadence, issuer: schedule.cadence });
  }
  // An exact source amount can still be materially different when cadence or
  // scope is missing, so create an owner exception without treating the
  // incomplete candidate as an allowance schedule or prefilling the rule.
  if (!exactCurrentSchedule) {
    const amount = terms?.amountMinor;
    const kind = terms?.amountKind;
    const currency = terms?.currency;
    const supportedKinds = new Set(["statement_credit", "fee_reimbursement", "closed_loop_cash"]);
    if (amount?.state === "observed_unconfirmed" && /^\d{1,12}$/.test(amount.value) &&
        evidenceUsesCurrentSource(amount, sources) && kind?.state === "observed_unconfirmed" && supportedKinds.has(kind.value) &&
        evidenceUsesCurrentSource(kind, sources) && currency?.state === "observed_unconfirmed" && currency.value === "USD" &&
        evidenceUsesCurrentSource(currency, sources)) {
      const amountMinor = Number(amount.value);
      if (Number.isSafeInteger(amountMinor) && amountMinor > 0 && benefit.capMinor !== amountMinor) {
        fields.push({ field: "allowance_amount_candidate", owner: benefit.capMinor, issuer: amount.value });
      }
    }
  }
  const enrollment = terms?.enrollmentRequirement;
  if (["required", "not_required"].includes(enrollment?.value) && enrollment.state === "observed_unconfirmed" &&
      evidenceUsesCurrentSource(enrollment, sources) && benefit.enrollmentRequirement !== enrollment.value) {
    fields.push({ field: "enrollment", owner: benefit.enrollmentRequirement, issuer: enrollment.value });
  }
  return fields;
}

function initialUnreviewedFields(benefit, terms, sources) {
  const findings = [];
  for (const fieldName of INITIAL_UNMODELED_FIELDS) {
    const field = terms?.[fieldName];
    if (!field || !["observed_unconfirmed", "disputed"].includes(field.state) || !evidenceUsesCurrentSource(field, sources)) continue;
    const ownerValue = benefit[fieldName];
    if (field.state !== "disputed" && ownerValue !== undefined && ownerValue !== null && stable(ownerValue) === stable(field.value)) continue;
    findings.push({ field: fieldName, owner: ownerValue ?? "not recorded in the confirmed benefit rule", issuer: signature(field) });
  }
  const schedule = terms?.amountSchedule;
  if (schedule && ["observed_unconfirmed", "disputed"].includes(schedule.state) && evidenceUsesCurrentSource(schedule, sources)) {
    const values = schedule.state === "observed_unconfirmed" && Array.isArray(schedule.value) ? schedule.value : [];
    const hasConflict = schedule.state === "disputed" || values.length > 1 || values.some((value) => value?.alternative === true);
    const kindNotRecorded = values.length === 1 && typeof values[0]?.kind === "string" && benefit.amountKind !== values[0].kind;
    if (hasConflict) findings.push({ field: "amountSchedule", owner: "one confirmed schedule", issuer: signature(schedule) });
    else if (kindNotRecorded) findings.push({ field: "amountKind", owner: "not recorded in the confirmed benefit rule", issuer: signature(schedule) });
  }
  return findings;
}

/** Return one stable owner-review obligation only for a fresh, matched, explicitly effective source change. */
export function issuerBenefitReviewObligation({ benefitRef, benefit, previousTerms, currentTerms, now }) {
  if (typeof benefitRef !== "string" || !benefit || benefit.ownerConfirmedTerms !== true ||
      !currentTerms || typeof currentTerms !== "object" || !/^\d{4}-\d{2}-\d{2}T/.test(now) || !Number.isFinite(Date.parse(now))) return null;
  const today = now.slice(0, 10);
  const currentSources = usableCurrentSources(currentTerms);
  const priorSources = usableCurrentSources(previousTerms);
  const currentMatchedSources = Array.isArray(currentTerms.sources) ? currentTerms.sources.filter((source) => source?.matchedBenefit === true) : [];
  const priorMatchedSources = Array.isArray(previousTerms?.sources) ? previousTerms.sources.filter((source) => source?.matchedBenefit === true) : [];
  let reason = null;
  let evidence = null;

  if (currentSources.length && explicitlyCurrent(currentTerms.terms, today)) {
    const changed = [];
    if (priorSources.length) {
      for (const fieldName of REVIEW_FIELDS) {
        const nextField = currentTerms.terms?.[fieldName];
        if (!nextField || !["observed_unconfirmed", "disputed"].includes(nextField.state) ||
            !evidenceUsesCurrentSource(nextField, currentSources)) continue;
        if (signature(previousTerms.terms?.[fieldName]) !== signature(nextField)) {
          changed.push({ field: fieldName, before: signature(previousTerms.terms?.[fieldName]), after: signature(nextField) });
        }
      }
      if (changed.length) reason = "issuer_terms_changed";
    } else {
      const mismatches = initialRuleMismatch(benefit, currentTerms.terms, currentSources);
      const unreviewed = initialUnreviewedFields(benefit, currentTerms.terms, currentSources);
      if (mismatches.length || unreviewed.length) {
        reason = "issuer_terms_differ_from_confirmed_rule";
        if (mismatches.length) changed.push(...mismatches);
        if (unreviewed.length) {
          if (!mismatches.length) reason = "issuer_terms_details_need_review";
          changed.push(...unreviewed);
        }
      }
    }
    if (reason) evidence = changed;
  }

  if (!reason && priorMatchedSources.some((source) => source.freshness === "fresh" && source.editionFreshness !== "stale") &&
      currentMatchedSources.length && currentMatchedSources.every((source) => source.freshness === "stale" || source.editionFreshness === "stale")) {
    reason = "issuer_terms_evidence_stale";
    evidence = currentMatchedSources.map((source) => source.snapshotRef).filter((value) => typeof value === "string").sort();
  }
  if (!reason) return null;

  const digest = createHash("sha256").update(stable({ benefitRef, reason, evidence })).digest("hex");
  return {
    kind: "wallet.issuer_terms_review",
    obligationKey: `issuer-benefit-review:${digest}`,
    reason,
  };
}
