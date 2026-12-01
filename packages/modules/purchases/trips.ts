import type { DateOnly, EvidenceRef, ResolvedDeadline, ReturnAuthorization, ReturnMethod, ReturnPackage } from "./types.ts";
import { isDateOnly } from "./deadlines.ts";

export interface LocationEligibility {
  packageId: string;
  methodId: string;
  state: "eligible" | "ineligible" | "unknown";
  evidence: EvidenceRef;
}

export interface TripLocation {
  id: string;
  name: string;
  currency: string;
  verifiedOpenOnPlanDate: boolean | null;
  travelMinutes: number | null;
  travelFeeMinor: number | null;
  travelEvidenceId: string | null;
  travelEvidence: EvidenceRef | null;
  openingEvidence: EvidenceRef | null;
  eligibility: LocationEligibility[];
}

export interface TripPackageInput {
  package: ReturnPackage;
  authorization: ReturnAuthorization;
  deadline: ResolvedDeadline;
  packagingReady: boolean | null;
  packagingEffortPoints: number | null;
  refundRiskPoints: number | null;
}

export interface TripPreferences {
  currency: string;
  plannedDate: DateOnly;
  feeWeight: number;
  timeWeight: number;
  effortWeight: number;
  refundRiskWeight: number;
  maxSearchNodes?: number;
}

export interface PlannedPackage {
  packageId: string;
  packageVersion: number;
  itemUnitIds: string[];
  authorizationId: string;
  authorizationVersion: number;
  merchantReturnId: string;
  methodId: string;
  methodName: string;
  locationId: string;
  locationName: string;
  eligibilityEvidenceId: string;
  authorizationEvidenceId: string;
  methodEvidenceId: string;
  selectedEvidenceId: string | null;
  openingEvidenceId: string;
  routeEvidenceId: string;
  routeEvidenceStatus: EvidenceRef["status"];
  deadlineEvidenceIds: string[];
  deadlineFactIds: string[];
  methodSelectedByOwner: boolean;
  separatePackage: true;
}

export interface TripPlan {
  status: "proposed";
  assignments: PlannedPackage[];
  stopIds: string[];
  packageCount: number;
  stopCount: number;
  returnFeesMinor: number | null;
  travelFeesMinor: number | null;
  totalFeesMinor: number | null;
  travelMinutes: number | null;
  packagingEffortPoints: number | null;
  refundRiskPoints: number | null;
  weightedScore: number;
  readyForOwnerTrip: boolean;
  externalActionSubmitted: false;
}

export interface TripPlanResult {
  state: "planned" | "no_feasible_plan" | "search_incomplete";
  options: TripPlan[];
  search: "exact" | "bounded";
  frontierComplete: boolean;
  nodesVisited: number;
  blockers: Array<{ packageId: string; reason: string }>;
  excludedCandidates: Array<{ packageId: string; locationId: string; methodId: string; reason: string }>;
}

interface Candidate {
  package: TripPackageInput;
  location: TripLocation;
  method: ReturnMethod;
  eligibility: LocationEligibility;
  packageFeeMinor: number;
}

interface ScoreVector {
  returnFees: number;
  travelFees: number;
  travelMinutes: number;
  effort: number;
  risk: number;
  weighted: number;
}

interface SearchPlan {
  assignments: Candidate[];
  locationCosts: Map<string, { fees: number; minutes: number }>;
  score: ScoreVector;
}

function validNonnegativeInteger(value: number | null): value is number {
  return value != null && Number.isSafeInteger(value) && value >= 0;
}

function safeAdd(left: number, right: number, label: string): number {
  const result = left + right;
  if (!Number.isSafeInteger(result)) throw new RangeError(`${label} exceeds safe integer range`);
  return result;
}

function methodCandidates(input: TripPackageInput, locations: TripLocation[], prefs: TripPreferences, excluded: TripPlanResult["excludedCandidates"]): Candidate[] {
  const { package: pkg, authorization } = input;
  const blockers: string[] = [];
  if (!pkg.active) blockers.push("package_inactive");
  if (pkg.authorizationId !== authorization.id) blockers.push("package_authorization_mismatch");
  if (pkg.progress === "merchant_received") blockers.push("package_already_received");
  if (authorization.state !== "authorized" || !authorization.merchantReturnId) blockers.push("merchant_authorization_not_current");
  if (input.deadline.state !== "confirmed" || !input.deadline.date || !isDateOnly(input.deadline.date) || !input.deadline.dateBasis || !input.deadline.evidenceIds.length) blockers.push("item_specific_deadline_not_confirmed");
  else if (prefs.plannedDate > input.deadline.date) blockers.push("planned_date_after_verified_deadline");
  if (input.packagingReady !== true) blockers.push(input.packagingReady === false ? "packaging_not_ready" : "packaging_state_unknown");
  if (!validNonnegativeInteger(input.packagingEffortPoints)) blockers.push("packaging_effort_estimate_unknown");
  if (!validNonnegativeInteger(input.refundRiskPoints)) blockers.push("refund_risk_estimate_unknown");
  if (blockers.length) {
    for (const location of locations) excluded.push({ packageId: pkg.id, locationId: location.id, methodId: "", reason: blockers.join(",") });
    return [];
  }
  const authorizedMethods = authorization.methods.filter((method) => method.evidence.status === "verified");
  const selectedMethods = authorizedMethods.filter((method) => method.selectedByOwner && method.selectedEvidenceId);
  const methods = selectedMethods.length ? selectedMethods : authorizedMethods;
  const candidates: Candidate[] = [];
  for (const location of locations) {
    if (location.currency !== prefs.currency) {
      excluded.push({ packageId: pkg.id, locationId: location.id, methodId: "", reason: "location_currency_requires_evidenced_conversion" });
      continue;
    }
    if (location.verifiedOpenOnPlanDate !== true) {
      excluded.push({ packageId: pkg.id, locationId: location.id, methodId: "", reason: location.verifiedOpenOnPlanDate === false ? "location_closed_on_planned_date" : "location_hours_unknown" });
      continue;
    }
    if (!location.openingEvidence || location.openingEvidence.status !== "verified") {
      excluded.push({ packageId: pkg.id, locationId: location.id, methodId: "", reason: "opening_hours_evidence_unverified_or_missing" });
      continue;
    }
    for (const method of methods) {
      if (typeof method.availableFrom !== "string" || !isDateOnly(method.availableFrom) || typeof method.availableTo !== "string" || !isDateOnly(method.availableTo)) {
        excluded.push({ packageId: pkg.id, locationId: location.id, methodId: method.methodId, reason: "authorized_method_availability_window_unknown" });
        continue;
      }
      if (prefs.plannedDate < method.availableFrom || prefs.plannedDate > method.availableTo) {
        excluded.push({ packageId: pkg.id, locationId: location.id, methodId: method.methodId, reason: "authorized_method_unavailable_on_planned_date" });
        continue;
      }
      const eligibility = location.eligibility.find((item) => item.packageId === pkg.id && item.methodId === method.methodId);
      if (!eligibility || eligibility.state !== "eligible" || eligibility.evidence.status !== "verified") {
        excluded.push({ packageId: pkg.id, locationId: location.id, methodId: method.methodId, reason: eligibility?.state === "unknown" ? "location_eligibility_unknown" : "location_not_verified_for_authorized_method" });
        continue;
      }
      if (method.authorizationId !== authorization.id || !authorization.methods.some((candidate) => candidate.methodId === method.methodId)) {
        excluded.push({ packageId: pkg.id, locationId: location.id, methodId: method.methodId, reason: "method_not_in_current_authorization" });
        continue;
      }
      if (method.feeCurrency !== prefs.currency || !validNonnegativeInteger(method.feeMinor)) {
        excluded.push({ packageId: pkg.id, locationId: location.id, methodId: method.methodId, reason: "return_fee_unknown_or_currency_mismatch" });
        continue;
      }
      if (!validNonnegativeInteger(location.travelFeeMinor) || !validNonnegativeInteger(location.travelMinutes) || !location.travelEvidenceId || !location.travelEvidence || location.travelEvidence.evidenceId !== location.travelEvidenceId || ["unverified", "stale", "disputed"].includes(location.travelEvidence.status)) {
        excluded.push({ packageId: pkg.id, locationId: location.id, methodId: method.methodId, reason: "manual_route_time_or_fee_evidence_missing" });
        continue;
      }
      candidates.push({ package: input, location, method, eligibility, packageFeeMinor: method.feeMinor });
    }
  }
  return candidates;
}

function scorePlan(assignments: Candidate[], preferences: TripPreferences, existingLocationCosts?: Map<string, { fees: number; minutes: number }>): { score: ScoreVector; locationCosts: Map<string, { fees: number; minutes: number }> } {
  const locationCosts = existingLocationCosts ? new Map(existingLocationCosts) : new Map<string, { fees: number; minutes: number }>();
  let returnFees = 0;
  let effort = 0;
  let risk = 0;
  for (const candidate of assignments) {
    returnFees = safeAdd(returnFees, candidate.packageFeeMinor, "Trip return fees");
    effort = safeAdd(effort, candidate.package.packagingEffortPoints ?? 0, "Trip packaging effort");
    risk = safeAdd(risk, candidate.package.refundRiskPoints ?? 0, "Trip refund risk");
    if (!locationCosts.has(candidate.location.id)) locationCosts.set(candidate.location.id, { fees: candidate.location.travelFeeMinor!, minutes: candidate.location.travelMinutes! });
  }
  const travelFees = [...locationCosts.values()].reduce((sum, cost) => safeAdd(sum, cost.fees, "Trip travel fees"), 0);
  const travelMinutes = [...locationCosts.values()].reduce((sum, cost) => safeAdd(sum, cost.minutes, "Trip travel time"), 0);
  const feeTotal = safeAdd(returnFees, travelFees, "Trip total fees");
  const weightedExact = BigInt(feeTotal) * BigInt(preferences.feeWeight)
    + BigInt(travelMinutes) * BigInt(preferences.timeWeight)
    + BigInt(effort) * BigInt(preferences.effortWeight)
    + BigInt(risk) * BigInt(preferences.refundRiskWeight);
  if (weightedExact > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("Weighted trip score exceeds safe integer range");
  const weighted = Number(weightedExact);
  return { score: { returnFees, travelFees, travelMinutes, effort, risk, weighted }, locationCosts };
}

function dominates(a: ScoreVector, b: ScoreVector): boolean {
  const noWorse = a.returnFees <= b.returnFees && a.travelFees <= b.travelFees && a.travelMinutes <= b.travelMinutes && a.effort <= b.effort && a.risk <= b.risk;
  const strictlyBetter = a.returnFees < b.returnFees || a.travelFees < b.travelFees || a.travelMinutes < b.travelMinutes || a.effort < b.effort || a.risk < b.risk;
  return noWorse && strictlyBetter;
}

function toTripPlan(plan: SearchPlan): TripPlan {
  const assignments = [...plan.assignments].sort((a, b) => a.package.package.id.localeCompare(b.package.package.id));
  const stopIds = [...new Set(assignments.map((candidate) => candidate.location.id))].sort();
  const returnFeesMinor = assignments.reduce((sum, candidate) => sum + candidate.packageFeeMinor, 0);
  const travelFeesMinor = [...plan.locationCosts.values()].reduce((sum, cost) => sum + cost.fees, 0);
  const travelMinutes = [...plan.locationCosts.values()].reduce((sum, cost) => sum + cost.minutes, 0);
  const effortKnown = assignments.every((candidate) => candidate.package.packagingEffortPoints != null);
  const riskKnown = assignments.every((candidate) => candidate.package.refundRiskPoints != null);
  const readyForOwnerTrip = assignments.every((candidate) =>
    candidate.package.authorization.state === "authorized" &&
    candidate.method.selectedByOwner && candidate.method.selectedEvidenceId != null &&
    candidate.package.packagingReady === true &&
    candidate.package.deadline.state === "confirmed");
  return {
    status: "proposed",
    assignments: assignments.map((candidate) => ({
      packageId: candidate.package.package.id,
      packageVersion: candidate.package.package.version,
      itemUnitIds: [...candidate.package.package.itemUnitIds],
      authorizationId: candidate.package.authorization.id,
      authorizationVersion: candidate.package.authorization.version,
      merchantReturnId: candidate.package.authorization.merchantReturnId!,
      methodId: candidate.method.methodId,
      methodName: candidate.method.name,
      locationId: candidate.location.id,
      locationName: candidate.location.name,
      eligibilityEvidenceId: candidate.eligibility.evidence.evidenceId,
      authorizationEvidenceId: candidate.package.authorization.evidenceIds[0] || "",
      methodEvidenceId: candidate.method.evidence.evidenceId,
      selectedEvidenceId: candidate.method.selectedEvidenceId,
      openingEvidenceId: candidate.location.openingEvidence!.evidenceId,
      routeEvidenceId: candidate.location.travelEvidence!.evidenceId,
      routeEvidenceStatus: candidate.location.travelEvidence!.status,
      deadlineEvidenceIds: [...candidate.package.deadline.evidenceIds],
      deadlineFactIds: [...candidate.package.deadline.factIds],
      methodSelectedByOwner: candidate.method.selectedByOwner,
      separatePackage: true,
    })),
    stopIds,
    packageCount: assignments.length,
    stopCount: stopIds.length,
    returnFeesMinor,
    travelFeesMinor,
    totalFeesMinor: returnFeesMinor + travelFeesMinor,
    travelMinutes,
    packagingEffortPoints: effortKnown ? assignments.reduce((sum, candidate) => sum + candidate.package.packagingEffortPoints!, 0) : null,
    refundRiskPoints: riskKnown ? assignments.reduce((sum, candidate) => sum + candidate.package.refundRiskPoints!, 0) : null,
    weightedScore: plan.score.weighted,
    readyForOwnerTrip,
    externalActionSubmitted: false,
  };
}

export function planReturnTrip(packages: TripPackageInput[], locations: TripLocation[], preferences: TripPreferences): TripPlanResult {
  if (!packages.length) return { state: "no_feasible_plan", options: [], search: "exact", frontierComplete: true, nodesVisited: 0, blockers: [], excludedCandidates: [] };
  if (new Set(packages.map((item) => item.package.id)).size !== packages.length) throw new Error("Trip packages must have unique IDs");
  if (!isDateOnly(preferences.plannedDate)) throw new RangeError("Trip planned date must be a valid ISO date-only value");
  if (!Number.isSafeInteger(preferences.feeWeight) || preferences.feeWeight < 0 || !Number.isSafeInteger(preferences.timeWeight) || preferences.timeWeight < 0 || !Number.isSafeInteger(preferences.effortWeight) || preferences.effortWeight < 0 || !Number.isSafeInteger(preferences.refundRiskWeight) || preferences.refundRiskWeight < 0) throw new RangeError("Trip weights must be nonnegative integers");
  if ([preferences.feeWeight, preferences.timeWeight, preferences.effortWeight, preferences.refundRiskWeight].every((weight) => weight === 0)) throw new RangeError("At least one trip preference weight must be positive");
  const excludedCandidates: TripPlanResult["excludedCandidates"] = [];
  const candidates = new Map<string, Candidate[]>();
  for (const input of packages) candidates.set(input.package.id, methodCandidates(input, locations, preferences, excludedCandidates));
  const blockers = packages.filter((item) => !candidates.get(item.package.id)!.length).map((item) => ({
    packageId: item.package.id,
    reason: [...new Set(excludedCandidates.filter((candidate) => candidate.packageId === item.package.id).map((candidate) => candidate.reason))].join("; ") || "No verified authorized route candidate",
  }));
  if (blockers.length) return { state: "no_feasible_plan", options: [], search: packages.length <= 8 ? "exact" : "bounded", frontierComplete: true, nodesVisited: 0, blockers, excludedCandidates };

  const orderedPackages = [...packages].sort((a, b) => candidates.get(a.package.id)!.length - candidates.get(b.package.id)!.length || a.package.id.localeCompare(b.package.id));
  const maxNodes = preferences.maxSearchNodes ?? 100_000;
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1) throw new RangeError("maxSearchNodes must be a positive integer");
  const selected: Candidate[] = [];
  const complete: SearchPlan[] = [];
  let nodesVisited = 0;
  let truncated = false;

  const visit = (index: number) => {
    if (nodesVisited >= maxNodes) { truncated = true; return; }
    nodesVisited += 1;
    if (index === orderedPackages.length) {
      const { score, locationCosts } = scorePlan(selected, preferences);
      complete.push({ assignments: [...selected], locationCosts, score });
      return;
    }
    const pkg = orderedPackages[index];
    for (const candidate of candidates.get(pkg.package.id)!) {
      if (nodesVisited >= maxNodes) { truncated = true; break; }
      selected.push(candidate);
      visit(index + 1);
      selected.pop();
    }
  };
  visit(0);

  const unique = new Map<string, SearchPlan>();
  for (const plan of complete) {
    const key = plan.assignments.map((candidate) => `${candidate.package.package.id}:${candidate.location.id}:${candidate.method.methodId}`).sort().join("|");
    unique.set(key, plan);
  }
  const plans = [...unique.values()];
  if (truncated && plans.length === 0) return { state: "search_incomplete", options: [], search: "bounded", frontierComplete: false, nodesVisited, blockers: [{ packageId: "", reason: "Route search reached its configured work bound before finding a complete plan" }], excludedCandidates };
  const frontier = plans.filter((candidate) => !plans.some((other) => other !== candidate && dominates(other.score, candidate.score)));
  frontier.sort((a, b) => a.score.weighted - b.score.weighted || a.assignments.map((item) => `${item.location.id}:${item.method.methodId}`).join("|").localeCompare(b.assignments.map((item) => `${item.location.id}:${item.method.methodId}`).join("|")));
  return {
    state: plans.length ? "planned" : "no_feasible_plan",
    options: frontier.slice(0, 32).map(toTripPlan),
    search: truncated || packages.length > 12 ? "bounded" : "exact",
    frontierComplete: !truncated && frontier.length <= 32,
    nodesVisited,
    blockers: [],
    excludedCandidates,
  };
}

export function routeIsCurrent(plan: TripPlan, currentPackages: ReturnPackage[], currentAuthorizations: ReturnAuthorization[]): boolean {
  const packages = new Map(currentPackages.map((pkg) => [pkg.id, pkg]));
  const authorizations = new Map(currentAuthorizations.map((authorization) => [authorization.id, authorization]));
  return plan.assignments.every((assignment) => {
    const pkg = packages.get(assignment.packageId);
    const authorization = authorizations.get(assignment.authorizationId);
    if (!pkg || !authorization || !pkg.active || pkg.version !== assignment.packageVersion || pkg.authorizationId !== authorization.id || authorization.state !== "authorized" || authorization.version !== assignment.authorizationVersion) return false;
    return authorization.methods.some((method) => method.methodId === assignment.methodId && method.evidence.status === "verified" && method.evidence.evidenceId === assignment.methodEvidenceId && method.selectedByOwner && method.selectedEvidenceId != null && method.selectedEvidenceId === assignment.selectedEvidenceId);
  });
}
